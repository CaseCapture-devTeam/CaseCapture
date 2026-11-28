// Real key pairs (Node's Web Crypto), IndexedDB keeping the non-extractable keys, and Node's own Blob.
// @vitest-environment node
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { TEAM_ACCOUNT_DEVICE_ID, TEAM_BOX_CHARS } from '@casecapture/shared';
import type { AuthPayload, UserDto } from '@/features/auth/api';
import { createSessionStore } from '@/features/auth/session';
import { memoryMeta } from '@/test/memoryMeta';
import { getCase } from '@/features/cases/repo';
import { ensureAccountLock, unlockWithPassword } from './accountLock';
import type { RecordedCall } from './fakeServer';
import { acceptStashedInvite } from './invite/acceptCore';
import { stashInvite } from './keys';
import { syncNow } from './lead/engine';
import { NEEDS_CHECK_MS } from './serverStore';
import { World, carriedAnywhere, keySpellings, makeLeadCase, type Person } from './teamHarness';

vi.setConfig({ testTimeout: 120000 });

/**
 * Everything every device sends, across the whole account-lock flow (sign-in, sign-up, a new device, a reset password, the "open it now" prompt, a link, a
 * lead's pass): the password is only in the sign-in and sign-up bodies and in the password check's body; no request holds a case key or anything of a private key
 * in the clear (the locked private key is the only private-key material that leaves, and it is ciphertext); and no address or header holds any of it.
 */

const DAY = 86_400_000;
let privateKey: CryptoKey;
let publicJwk: Awaited<ReturnType<typeof exportJWK>>;
beforeAll(async () => {
  const pair = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
  privateKey = pair.privateKey;
  publicJwk = await exportJWK(pair.publicKey);
});

let w: World;
let lead: Person;
let col: Person;
/** The sign-in and sign-up requests (they are not team calls: the session records them here). */
let session: RecordedCall[];
beforeEach(() => {
  w = new World();
  lead = w.person('Dr. Lead', 'endo');
  col = w.person('Dr. Colleague', 'perio');
  session = [];
});
afterEach(async () => {
  await w.cleanup();
});

const record = (method: string, args: unknown[]): RecordedCall => {
  const call = { method, args, text: [method, JSON.stringify(args)].join('\n'), hex: '' };
  session.push(call);
  return call;
};

/** A real session store signing the person in (or up) on their device, with the account lock wired exactly as the app wires it. */
async function enter(p: Person, how: 'login' | 'register', password: string = p.password): Promise<void> {
  const now = Date.now();
  const user: UserDto = {
    id: p.userId,
    name: p.name,
    email: 'x@example.com',
    phone: '+201012345678',
    role: 'user',
    emailVerified: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  const licence = await new SignJWT({
    v: 2,
    name: p.name,
    plan: { id: 'trial', name: 'Free trial', billing: null },
    features: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: false, templates: true },
    quota: { monthlyLimit: null, usedThisPeriod: 0, periodStart: 0, periodEnd: 0, bonusRemaining: 0, trialLimit: 3, trialUsed: 0, isTrial: true },
    subscriptionEnd: null,
    countRule: 'export',
    offlineUntil: now + 14 * DAY,
    serverTime: now,
  })
    .setProtectedHeader({ alg: 'EdDSA' })
    .setSubject(p.userId)
    .setIssuer('casecapture')
    .setAudience('casecapture-app')
    .setIssuedAt(Math.floor(now / 1000))
    .setExpirationTime(Math.floor((now + 14 * DAY) / 1000))
    .sign(privateKey);
  const payload: AuthPayload = { user, accessToken: 'token', licence };
  let pending: Promise<unknown> = Promise.resolve();
  const store = createSessionStore({
    meta: memoryMeta({}),
    api: {
      login: async (identifier, pw) => (record('login', [identifier, pw]), payload),
      register: async (body) => (record('register', [body]), payload),
      logout: async () => undefined,
      refresh: async () => payload,
    },
    publicJwk,
    now: () => Date.now(),
    // The person's own database is already open (`w.as`).
    openUserDb: async () => undefined,
    claimLegacy: async () => undefined,
    closeUserDb: () => undefined,
    setAccessToken: () => undefined,
    onPassword: (pw) => (pending = ensureAccountLock(pw, p.deps.api)),
  });
  await w.as(p, async () => {
    if (how === 'login') await store.getState().login('x@example.com', password);
    else await store.getState().register({ name: p.name, phone: '+201012345678', email: 'x@example.com', password });
    await pending;
  });
}

describe('privacy of the account lock', () => {
  it('captures every request of every device: the password only where it belongs, no case key or private key in the clear, nothing in any address or header', async () => {
    // The lead shares a case from an enrolled device.
    const { c, teamId } = await w.as(lead, async () => {
      const { c } = await makeLeadCase();
      const s = await lead.store.share(c.id, { showPatient: false, allowExport: true });
      return { c, teamId: s.teamCaseId };
    });
    await w.enroll(lead);
    const caseKey = (await w.as(lead, () => getCase(c.id)))!.team!.key;

    const linkMate = w.person('Dr. Linked', 'ortho');
    const lateMate = w.person('Dr. Late', 'surgery');
    const promptMate = w.person('Dr. Prompt', 'prostho');
    const newcomer = w.person('Dr. Newcomer', 'endo');
    const typoMate = w.person('Dr. Typo', 'perio');

    // The colleague signs in (an account lock is made) and is added by name; a brand-new device of theirs signs in.
    await enter(col, 'login');
    const colInvite = await w.as(lead, () => lead.store.inviteDentist(c.id, { userId: col.userId, name: col.name, role: 'contributor', stageIds: [] }));
    await w.server.as(col.userId).acceptInvite(colInvite.inviteId);
    const col2 = w.device(col);
    await enter(col2, 'login');
    await w.as(col2, () => col2.store.listShared());
    // A dentist who signs UP gets a lock too; a reset password makes a new lock; a late joiner by name has none yet when added.
    await enter(newcomer, 'register');
    w.server.setPassword(col.userId, 'The-New-Password-7');
    const col3 = w.device(col);
    await enter(col3, 'login', 'The-New-Password-7');
    const lateInvite = await w.as(lead, () => lead.store.inviteDentist(c.id, { userId: lateMate.userId, name: lateMate.name, role: 'viewer', stageIds: [] }));
    await w.server.as(lateMate.userId).acceptInvite(lateInvite.inviteId);
    await enter(lateMate, 'login');
    await w.as(lead, () => syncNow(c.id, lead.deps));
    w.server.advance(NEEDS_CHECK_MS + 1);
    await w.as(col3, () => col3.store.listShared());
    // A colleague who joined by link: their device hands the key to their account; another device opens with only the password.
    await w.enroll(linkMate);
    await enter(linkMate, 'login');
    const invite = await w.as(lead, () => lead.store.invite(c.id, { role: 'viewer', stageIds: [] }));
    stashInvite(invite.inviteId, invite.url.split('#k=')[1]!);
    await w.as(linkMate, () => acceptStashedInvite({ api: w.server.as(linkMate.userId) }));
    await w.as(linkMate, () => linkMate.store.open(teamId));
    const linkMate2 = w.device(linkMate);
    await enter(linkMate2, 'login');
    expect((await w.as(linkMate2, () => linkMate2.store.listShared()))[0]).toMatchObject({ id: teamId, locked: false });
    // The "open it now" prompt on an already signed-in device that has no lock and none exists yet: the password check, then the lock.
    const promptInvite = await w.as(lead, () =>
      lead.store.inviteDentist(c.id, { userId: promptMate.userId, name: promptMate.name, role: 'viewer', stageIds: [] }),
    );
    await w.server.as(promptMate.userId).acceptInvite(promptInvite.inviteId);
    expect(await w.as(promptMate, () => unlockWithPassword(promptMate.password, promptMate.deps.api))).toBe('opened');
    // A typo on a device with no lock to open against goes to the password check alone and makes nothing.
    expect(await w.as(typoMate, () => unlockWithPassword('not-my-password', typoMate.deps.api))).toBe('wrong');
    expect(w.server.accountOf(typoMate.userId)).toBeNull();
    // A typo against a lock that exists never leaves the device at all.
    expect(await w.as(promptMate, () => unlockWithPassword('not-my-password-either', promptMate.deps.api))).toBe('wrong');
    await w.as(lead, () => syncNow(c.id, lead.deps));
    expect((await w.as(promptMate, () => promptMate.store.listShared()))[0]).toMatchObject({ id: teamId, locked: false });

    const people = [lead, col, col2, col3, linkMate, linkMate2, lateMate, promptMate, newcomer, typoMate];
    const team = people.flatMap((p) => p.calls);
    const all = [...team, ...session];
    expect(team.length).toBeGreaterThan(40);
    expect(team.some((x) => x.method === 'getAccountLock')).toBe(true);
    expect(team.some((x) => x.method === 'putAccountLock')).toBe(true);
    expect(team.some((x) => x.method === 'checkPassword')).toBe(true);
    expect(session.map((x) => x.method)).toContain('register');

    // 1. The password: only in sign-in / sign-up bodies and in the password check's body.
    const passwords = [...people.map((p) => p.password), 'The-New-Password-7'];
    const allowed = new Set(['login', 'register', 'checkPassword']);
    for (const pw of passwords) {
      for (const call of all) if (call.text.includes(pw)) expect(allowed.has(call.method), `${call.method} carried a password`).toBe(true);
    }
    // The check carried exactly what was typed, nowhere else (not in the method name line, so not in an address either).
    const checks = team.filter((x) => x.method === 'checkPassword');
    expect(checks.map((x) => x.args)).toEqual([[promptMate.password], ['not-my-password']]);
    expect(carriedAnywhere(all, 'not-my-password-either')).toBe(false);

    // 2. No case key in any spelling, anywhere.
    for (const spelling of keySpellings(caseKey)) expect(carriedAnywhere(all, spelling), spelling.slice(0, 8)).toBe(false);
    // 3. Nothing PKCS#8-like in the clear (a PKCS#8 wrapper starts "MIIEv" and holds "AQEFAASC"); public keys are allowed; no JWK field of a private key.
    expect(all.some((x) => /MIIE[vuw]|AQEFAASC/.test(x.text))).toBe(false);
    expect(all.some((x) => /"d":|"dp":|"dq":|privateKey|BEGIN PRIVATE/.test(x.text))).toBe(false);
    expect(carriedAnywhere(team, 'MIIBIj')).toBe(true);
    // The locked private key is the only private-key material: ciphertext of the right size, never a key that decodes as a PKCS#8 structure.
    const wrapped = team.filter((x) => x.method === 'putAccountLock').map((x) => (x.args[0] as { wrappedKey: string }).wrappedKey);
    expect(wrapped.length).toBeGreaterThanOrEqual(5);
    for (const k of wrapped) {
      const bytes = Buffer.from(k, 'base64url');
      expect(bytes[0]).not.toBe(0x30);
      expect(bytes.length).toBeGreaterThan(1200);
    }
    // 4. Boxes (for devices and for accounts) are 342 characters, and the server holds nothing readable.
    const sent = team
      .filter((x) => x.method === 'addMember' || x.method === 'putBoxes')
      .flatMap((x) => {
        const body = x.args[1] as { boxes?: Array<{ box: string; deviceId: string }> } | Array<{ box: string; deviceId: string }>;
        return Array.isArray(body) ? body : (body.boxes ?? []);
      });
    expect(sent.some((b) => b.deviceId === TEAM_ACCOUNT_DEVICE_ID)).toBe(true);
    for (const b of sent) expect(b.box).toMatch(/^[A-Za-z0-9_-]{342}$/);
    for (const b of w.server.boxesOf(teamId)) {
      expect(b.box).toHaveLength(TEAM_BOX_CHARS);
      expect(keySpellings(caseKey)).not.toContain(b.box);
    }
    // 5. No address or header: the first line of every request is the call's name (no address at all), and a header line, where there is one, holds only a device id.
    for (const x of all) {
      const lines = x.text.split('\n');
      expect(lines[0]).toMatch(/^[A-Za-z]+$/);
      for (const line of lines.filter((l) => l.startsWith('X-Team-Device: '))) expect(line).toMatch(/^X-Team-Device: [A-Za-z0-9_-]{12}$/);
    }
    // 6. What the server holds of the lock is locked, not readable: the server never saw the password either.
    for (const p of [col, linkMate]) {
      const held = w.server.accountOf(p.userId)!;
      expect(JSON.stringify(held)).not.toContain(p.password);
      expect(held.wrappedKey).not.toMatch(/MIIE/);
    }
  });
});

import { describe, expect, it } from 'vitest';
import { NOTIFICATION_TYPES } from './billing.js';
import { chargeRequestSchema } from './charges.js';
import { FEATURES } from './events.js';
import { pulseResponseSchema } from './pulse.js';
import { rulesSettingsPutSchema, rulesSettingsSchema, DEFAULT_TEAM_CASE_FREE } from './settings.js';
import * as T from './teamCase.js';

const ID = 'AbCd_fGh-JkLmNoP'; // 16 chars
const ID2 = 'ZZZZ_fGh-JkLmNoP';
const ENTRY_ID = 'abcDEF123_-x'; // 12 chars
const UUID = '7d0f0c1e-5b7a-4b3e-9a55-0a1b2c3d4e5f';
const UUID2 = '1c9d3a52-8f40-4e0b-b1f7-6a2d9c0e7b34';
const DEVICE = 'dEv_ice-0001'; // 12 chars
const DEVICE2 = 'dEv_ice-0002';
const b64 = (n: number) => 'A'.repeat(n);
const KEY = b64(392); // an RSA-2048 SPKI in base64url
const BOX = b64(342); // one RSA-OAEP 2048 box
const boxIn = (userId = UUID, deviceId = DEVICE) => ({ userId, deviceId, box: BOX });

const caseDto = {
  id: ID, leadId: 'u1', leadName: 'Dr Yousef', role: 'lead', allowExport: true, bodyRev: 1, bodySize: 1000, entryCount: 0, memberCount: 0,
  createdAt: 1, activeAt: 1, changedAt: 1, endsAt: 2, lastSeq: 0,
};
const memberDto = { userId: 'u2', name: 'Dr Sara', specialty: 'endo', role: 'contributor', stageGrant: b64(60), joinedAt: 5, removedAt: null };
const entryDto = { seq: 1, id: ENTRY_ID, authorId: 'u2', kind: 'comment', data: b64(60), createdAt: 9 };
const blobDto = { id: ID, size: 10, addedBy: null, createdAt: 9 };
const inviteDto = { id: ID2, role: 'viewer', stageGrant: null, forUserId: null, uses: 0, maxUses: 1, createdAt: 1, expiresAt: 2, revokedAt: null };

describe('the team case constants (design section 3)', () => {
  it('has exactly the agreed numbers', () => {
    expect(T.TEAM_CASE_DAYS).toBe(180);
    expect(T.TEAM_INVITE_DAYS).toBe(14);
    expect(T.TEAM_INVITE_MAX_USES).toBe(1);
    expect(T.TEAM_BODY_MAX_BYTES).toBe(1_048_576);
    expect(T.TEAM_BLOB_MAX_BYTES).toBe(700 * 1024);
    expect([T.TEAM_BLOBS_MAX, T.TEAM_BLOBS_MAX_BYTES]).toEqual([80, 32 * 1024 * 1024]);
    expect([T.TEAM_PHOTOS_MAX, T.TEAM_PHOTO_PX, T.TEAM_PHOTO_QUALITY, T.TEAM_THUMB_PX]).toEqual([60, 1600, 0.78, 200]);
    expect([T.TEAM_ENTRY_DATA_MIN, T.TEAM_ENTRY_DATA_MAX, T.TEAM_ENTRIES_MAX, T.TEAM_ENTRIES_PER_DAY, T.TEAM_ENTRIES_PAGE]).toEqual([40, 12_000, 5_000, 300, 300]);
    expect([T.TEAM_MEMBERS_MAX, T.TEAM_CASES_LIVE_MAX, T.TEAM_CONTRIBUTOR_BLOBS_PER_DAY]).toEqual([20, 200, 10]);
    expect([T.TEAM_TEASER_MAX, T.TEAM_STAGE_GRANT_MAX]).toEqual([12_000, 2_000]);
    expect([T.TEAM_CASE_FREE_DEFAULT, T.TEAM_CASE_FREE_MIN, T.TEAM_CASE_FREE_MAX, T.TEAM_CASE_WALLET_CYCLE]).toEqual([2, 0, 20, -1]);
    expect([...T.TEAM_ENTRY_KINDS]).toEqual(['step', 'comment', 'proposal', 'decision', 'photo', 'chart']);
    expect([...T.TEAM_MEMBER_ROLES]).toEqual(['contributor', 'viewer']);
  });

  it('has exactly the agreed error codes', () => {
    expect(T.TEAM_CASE_GONE).toBe('team_case_gone');
    expect(T.TEAM_INVITE_GONE).toBe('team_invite_gone');
    expect(T.TEAM_CASE_UNPAID).toBe('team_case_unpaid');
    expect(T.TEAM_CASE_EXISTS).toBe('team_case_exists');
    expect(T.TEAM_CASE_LIMIT).toBe('team_case_limit');
    expect(T.TEAM_CASE_NOT_READY).toBe('team_case_not_ready');
    expect(T.TEAM_BODY_CONFLICT).toBe('team_body_conflict');
    expect(T.TEAM_BODY_PRECONDITION).toBe('team_body_precondition');
    expect(T.TEAM_READ_ONLY).toBe('team_read_only');
    expect(T.TEAM_KIND_FORBIDDEN).toBe('team_kind_forbidden');
    expect(T.TEAM_BLOB_LIMIT).toBe('team_blob_limit');
    expect(T.TEAM_ENTRY_LIMIT).toBe('team_entry_limit');
    expect(T.TEAM_FULL).toBe('team_full');
    expect(T.TEAM_DEVICE_INVALID).toBe('team_device_invalid');
    expect(T.TEAM_MEMBER_EXISTS).toBe('team_member_exists');
    expect(T.TEAM_MEMBER_NOT_DENTIST).toBe('team_member_invalid');
    expect(T.TEAM_BOX_FORBIDDEN).toBe('team_box_forbidden');
    expect(new Set(Object.values(T.TEAM_ERROR)).size).toBe(21);
  });

  it('has exactly the agreed device-lock numbers', () => {
    expect([T.TEAM_DEVICE_KEY_MIN, T.TEAM_DEVICE_KEY_MAX, T.TEAM_DEVICES_MAX]).toEqual([380, 420, 8]);
    expect([T.TEAM_BOX_CHARS, T.TEAM_BOXES_PER_CALL_MAX]).toEqual([342, 40]);
    expect(T.TEAM_DEVICE_HEADER).toBe('X-Team-Device');
    expect(T.TEAM_DEVICE_ID_RE.test(DEVICE)).toBe(true);
    expect(T.TEAM_DEVICE_ID_RE.test(ID)).toBe(false);
    expect(T.TEAM_DEVICE_ID_RE.test('has space12')).toBe(false);
  });

  it('says which entry kinds each role may write', () => {
    expect(T.TEAM_ENTRY_KINDS_BY_ROLE.lead).toEqual(['step', 'comment', 'decision', 'photo']);
    expect(T.TEAM_ENTRY_KINDS_BY_ROLE.contributor).toEqual(['step', 'comment', 'proposal', 'photo', 'chart']);
    expect(T.TEAM_ENTRY_KINDS_BY_ROLE.viewer).toEqual([]);
    for (const kinds of Object.values(T.TEAM_ENTRY_KINDS_BY_ROLE)) for (const k of kinds) expect(T.TEAM_ENTRY_KINDS).toContain(k);
  });

  it('counts the 180 case days from the last activity and the 14 invite days from creation', () => {
    // in January (no clock change in between) calendar days are exactly 24-hour days
    const january = Date.UTC(2026, 0, 5, 12);
    expect(T.teamCaseEndsAt(january, 'Asia/Riyadh')).toBe(january + 180 * 86_400_000);
    expect(T.teamInviteEndsAt(january)).toBe(january + 14 * 86_400_000);
    // the server's own rule has a day of room
    expect(T.teamCaseStopsAt(january)).toBe(january + 181 * 86_400_000);
  });

  it('knows the shape of an id: 16 URL-safe characters (an entry id: 12)', () => {
    expect(T.TEAM_CASE_ID_RE.test(ID)).toBe(true);
    for (const bad of ['', 'short', 'x'.repeat(17), 'has space 1234567', 'plus+plus+plus++', 'slash/slash/slash']) expect(T.TEAM_CASE_ID_RE.test(bad), bad).toBe(false);
    expect(T.TEAM_ENTRY_ID_RE.test(ENTRY_ID)).toBe(true);
    expect(T.TEAM_ENTRY_ID_RE.test(ID)).toBe(false);
  });
});

describe('the base64url ciphertext validators', () => {
  it('an entry data field is 40..12,000 base64url characters', () => {
    expect(T.teamEntryDataSchema.safeParse(b64(40)).success).toBe(true);
    expect(T.teamEntryDataSchema.safeParse(b64(12_000)).success).toBe(true);
    expect(T.teamEntryDataSchema.safeParse(b64(39)).success).toBe(false);
    expect(T.teamEntryDataSchema.safeParse(b64(12_001)).success).toBe(false);
    for (const bad of [b64(39) + '+', b64(39) + '=', b64(39) + ' ', b64(39) + '/', 5, null]) expect(T.teamEntryDataSchema.safeParse(bad).success, String(bad)).toBe(false);
    expect(T.teamEntryDataSchema.safeParse('A-_'.repeat(20)).success).toBe(true);
  });
  it('a teaser is at most 12,000 and a stage grant at most 2,000 characters', () => {
    expect(T.teamTeaserSchema.safeParse(b64(12_000)).success).toBe(true);
    expect(T.teamTeaserSchema.safeParse(b64(12_001)).success).toBe(false);
    expect(T.teamStageGrantSchema.safeParse(b64(2_000)).success).toBe(true);
    expect(T.teamStageGrantSchema.safeParse(b64(2_001)).success).toBe(false);
    expect(T.teamStageGrantSchema.safeParse('').success).toBe(false);
  });
});

describe('the DTOs', () => {
  it('accept what the server sends and refuse any extra key (nothing can ride along)', () => {
    expect(T.teamCaseDtoSchema.safeParse(caseDto).success).toBe(true);
    expect(T.teamMemberDtoSchema.safeParse(memberDto).success).toBe(true);
    expect(T.teamEntryDtoSchema.safeParse(entryDto).success).toBe(true);
    expect(T.teamBlobDtoSchema.safeParse(blobDto).success).toBe(true);
    expect(T.teamInviteDtoSchema.safeParse(inviteDto).success).toBe(true);
    for (const [schema, dto] of [[T.teamCaseDtoSchema, caseDto], [T.teamMemberDtoSchema, memberDto], [T.teamEntryDtoSchema, entryDto], [T.teamBlobDtoSchema, blobDto], [T.teamInviteDtoSchema, inviteDto]] as const) {
      expect(schema.safeParse({ ...dto, phone: '010' }).success).toBe(false);
    }
  });
  it('an entry kind is one of the six words (the sixth, `chart`, is a tooth-chart edit of a colleague), an invite role is never lead', () => {
    expect(T.teamEntryDtoSchema.safeParse({ ...entryDto, kind: 'journal' }).success).toBe(false);
    expect(T.teamEntryDtoSchema.safeParse({ ...entryDto, kind: 'chart' }).success).toBe(true);
    expect(T.teamEntryDtoSchema.safeParse({ ...entryDto, kind: 'charts' }).success).toBe(false);
    expect(T.teamInviteDtoSchema.safeParse({ ...inviteDto, role: 'lead' }).success).toBe(false);
    expect(T.teamMemberDtoSchema.safeParse({ ...memberDto, role: 'lead' }).success).toBe(true);
    expect(T.teamCaseDtoSchema.safeParse({ ...caseDto, role: 'owner' }).success).toBe(false);
  });
  it('an invite allows 1 to 20 uses', () => {
    expect(T.teamInviteDtoSchema.safeParse({ ...inviteDto, maxUses: 20 }).success).toBe(true);
    expect(T.teamInviteDtoSchema.safeParse({ ...inviteDto, maxUses: 21 }).success).toBe(false);
    expect(T.teamInviteDtoSchema.safeParse({ ...inviteDto, maxUses: 0 }).success).toBe(false);
  });
});

describe('the request bodies', () => {
  it('create: needs a uuid, takes an optional teaser and allowExport, refuses anything else', () => {
    expect(T.createTeamCaseBodySchema.safeParse({ chargeFor: UUID }).success).toBe(true);
    expect(T.createTeamCaseBodySchema.safeParse({ chargeFor: UUID, teaser: b64(100), allowExport: false }).success).toBe(true);
    expect(T.createTeamCaseBodySchema.safeParse({}).success).toBe(false);
    expect(T.createTeamCaseBodySchema.safeParse({ chargeFor: 'nope' }).success).toBe(false);
    expect(T.createTeamCaseBodySchema.safeParse({ chargeFor: UUID, key: 'k' }).success).toBe(false);
    expect(T.createTeamCaseBodySchema.safeParse({ chargeFor: UUID, teaser: 'has space' + b64(40) }).success).toBe(false);
  });
  it('patch case: at least one of allowExport / teaser', () => {
    expect(T.patchTeamCaseBodySchema.safeParse({ allowExport: false }).success).toBe(true);
    expect(T.patchTeamCaseBodySchema.safeParse({ teaser: b64(50) }).success).toBe(true);
    expect(T.patchTeamCaseBodySchema.safeParse({}).success).toBe(false);
    expect(T.patchTeamCaseBodySchema.safeParse({ title: 'x' }).success).toBe(false);
  });
  it('delete blobs: 1 to 40 ids of the right shape', () => {
    expect(T.deleteTeamBlobsBodySchema.safeParse({ ids: [ID] }).success).toBe(true);
    expect(T.deleteTeamBlobsBodySchema.safeParse({ ids: Array.from({ length: 40 }, () => ID) }).success).toBe(true);
    expect(T.deleteTeamBlobsBodySchema.safeParse({ ids: Array.from({ length: 41 }, () => ID) }).success).toBe(false);
    expect(T.deleteTeamBlobsBodySchema.safeParse({ ids: [] }).success).toBe(false);
    expect(T.deleteTeamBlobsBodySchema.safeParse({ ids: ['short'] }).success).toBe(false);
  });
  it('append entry: a 12-char id, one of the six kinds, ciphertext data; nothing else', () => {
    expect(T.appendTeamEntryBodySchema.safeParse({ id: ENTRY_ID, kind: 'chart', data: b64(60) }).success).toBe(true);
    expect(T.appendTeamEntryBodySchema.safeParse({ id: ENTRY_ID, kind: 'step', data: b64(60) }).success).toBe(true);
    expect(T.appendTeamEntryBodySchema.safeParse({ id: ID, kind: 'step', data: b64(60) }).success).toBe(false);
    expect(T.appendTeamEntryBodySchema.safeParse({ id: ENTRY_ID, kind: 'member_joined', data: b64(60) }).success).toBe(false);
    expect(T.appendTeamEntryBodySchema.safeParse({ id: ENTRY_ID, kind: 'step', data: b64(60), authorId: 'u1' }).success).toBe(false);
    expect(T.appendTeamEntryBodySchema.safeParse({ id: ENTRY_ID, kind: 'step', data: '{"text":"plain json"}' }).success).toBe(false);
  });
  it('create invite: a member role (never lead), optional ciphertext stage grant and account uuid', () => {
    expect(T.createTeamInviteBodySchema.safeParse({ role: 'viewer' }).success).toBe(true);
    expect(T.createTeamInviteBodySchema.safeParse({ role: 'contributor', stageGrant: b64(80), forUserId: UUID }).success).toBe(true);
    expect(T.createTeamInviteBodySchema.safeParse({ role: 'lead' }).success).toBe(false);
    expect(T.createTeamInviteBodySchema.safeParse({ role: 'viewer', forUserId: 'u1' }).success).toBe(false);
    expect(T.createTeamInviteBodySchema.safeParse({ role: 'viewer', stageGrant: 'p:1,p:2' }).success).toBe(false);
  });
  it('patch member: a role and/or a stage grant (null clears it); at least one', () => {
    expect(T.patchTeamMemberBodySchema.safeParse({ role: 'viewer' }).success).toBe(true);
    expect(T.patchTeamMemberBodySchema.safeParse({ stageGrant: null }).success).toBe(true);
    expect(T.patchTeamMemberBodySchema.safeParse({ stageGrant: b64(50), role: 'contributor' }).success).toBe(true);
    expect(T.patchTeamMemberBodySchema.safeParse({}).success).toBe(false);
    expect(T.patchTeamMemberBodySchema.safeParse({ role: 'lead' }).success).toBe(false);
  });
  it('open case: the after query is a whole number, 0 or more', () => {
    expect(T.openTeamCaseQuerySchema.parse({ after: '12' })).toEqual({ after: 12 });
    expect(T.openTeamCaseQuerySchema.parse({})).toEqual({});
    expect(T.openTeamCaseQuerySchema.safeParse({ after: '-1' }).success).toBe(false);
    expect(T.openTeamCaseQuerySchema.safeParse({ after: 'x' }).success).toBe(false);
    expect(T.openTeamCaseQuerySchema.safeParse({ after: '1.5' }).success).toBe(false);
  });
});

describe('the responses', () => {
  it('list, create, open, patch read what the server sends', () => {
    expect(T.listTeamCasesResponseSchema.safeParse({ led: [caseDto], joined: [] }).success).toBe(true);
    expect(T.createTeamCaseResponseSchema.safeParse({ case: caseDto }).success).toBe(true);
    expect(T.openTeamCaseResponseSchema.safeParse({ case: caseDto, role: 'lead', members: [memberDto], entries: [entryDto], more: false }).success).toBe(true);
    expect(T.openTeamCaseResponseSchema.safeParse({ case: caseDto, role: 'lead', members: [], entries: [], more: true, blobs: [blobDto], invites: [inviteDto] }).success).toBe(true);
    expect(T.openTeamCaseResponseSchema.safeParse({ case: caseDto, role: 'lead', members: [], entries: Array.from({ length: 301 }, () => entryDto), more: true }).success).toBe(false);
    expect(T.patchTeamMemberResponseSchema.safeParse({ member: memberDto }).success).toBe(true);
    expect(T.patchTeamCaseResponseSchema.safeParse({ case: caseDto }).success).toBe(true);
  });
  it('the small answers are exact', () => {
    expect(T.putTeamBodyResponseSchema.safeParse({ rev: 2 }).success).toBe(true);
    expect(T.putTeamBodyResponseSchema.safeParse({ rev: 0 }).success).toBe(false);
    expect(T.addTeamBlobResponseSchema.safeParse({ id: ID }).success).toBe(true);
    expect(T.deleteTeamBlobsResponseSchema.safeParse({ deleted: 3 }).success).toBe(true);
    expect(T.appendTeamEntryResponseSchema.safeParse({ seq: 4 }).success).toBe(true);
    expect(T.appendTeamEntryResponseSchema.safeParse({ seq: 4, duplicate: true }).success).toBe(true);
    expect(T.appendTeamEntryResponseSchema.safeParse({ seq: 4, duplicate: false }).success).toBe(false);
    expect(T.createTeamInviteResponseSchema.safeParse({ invite: inviteDto }).success).toBe(true);
    expect(T.acceptTeamInviteResponseSchema.safeParse({ teamCaseId: ID, role: 'viewer', already: false }).success).toBe(true);
    expect(T.acceptTeamInviteResponseSchema.safeParse({ teamCaseId: ID, role: 'lead', already: false }).success).toBe(false);
    for (const s of [T.deleteTeamCaseResponseSchema, T.revokeTeamInviteResponseSchema, T.removeTeamMemberResponseSchema]) {
      expect(s.safeParse({ ok: true }).success).toBe(true);
      expect(s.safeParse({ ok: false }).success).toBe(false);
      expect(s.safeParse({ ok: true, extra: 1 }).success).toBe(false);
    }
  });
  it('the public invite answer carries a name, a ciphertext teaser (or null) and used; nothing else', () => {
    expect(T.publicTeamInviteResponseSchema.safeParse({ leadName: 'Dr Yousef', teaser: null, used: false }).success).toBe(true);
    expect(T.publicTeamInviteResponseSchema.safeParse({ leadName: 'Dr Yousef', teaser: b64(200), used: true }).success).toBe(true);
    expect(T.publicTeamInviteResponseSchema.safeParse({ leadName: 'Dr Yousef', teaser: null, used: false, specialty: 'endo' }).success).toBe(false);
  });
});

describe('the device locks', () => {
  it('a device is a 12-character id and a 380..420 character base64url public key; nothing else rides along', () => {
    expect(T.teamDevicePublicSchema.safeParse({ deviceId: DEVICE, publicKey: KEY }).success).toBe(true);
    expect(T.putTeamDeviceBodySchema.safeParse({ deviceId: DEVICE, publicKey: b64(380) }).success).toBe(true);
    expect(T.putTeamDeviceBodySchema.safeParse({ deviceId: DEVICE, publicKey: b64(420) }).success).toBe(true);
    expect(T.putTeamDeviceBodySchema.safeParse({ deviceId: DEVICE, publicKey: b64(379) }).success).toBe(false);
    expect(T.putTeamDeviceBodySchema.safeParse({ deviceId: DEVICE, publicKey: b64(421) }).success).toBe(false);
    expect(T.putTeamDeviceBodySchema.safeParse({ deviceId: DEVICE, publicKey: b64(391) + '+' }).success).toBe(false);
    expect(T.putTeamDeviceBodySchema.safeParse({ deviceId: DEVICE, publicKey: b64(391) + '=' }).success).toBe(false);
    expect(T.putTeamDeviceBodySchema.safeParse({ deviceId: 'short', publicKey: KEY }).success).toBe(false);
    expect(T.putTeamDeviceBodySchema.safeParse({ deviceId: DEVICE + 'x', publicKey: KEY }).success).toBe(false);
    expect(T.putTeamDeviceBodySchema.safeParse({ deviceId: 'has space!!!', publicKey: KEY }).success).toBe(false);
    expect(T.putTeamDeviceBodySchema.safeParse({ publicKey: KEY }).success).toBe(false);
    expect(T.putTeamDeviceBodySchema.safeParse({ deviceId: DEVICE, publicKey: KEY, userId: UUID }).success).toBe(false);
    expect(T.putTeamDeviceResponseSchema.safeParse({ deviceId: DEVICE }).success).toBe(true);
    expect(T.putTeamDeviceResponseSchema.safeParse({ deviceId: DEVICE, ok: true }).success).toBe(false);
  });
  it('the devices of a dentist: at most 8 public keys', () => {
    expect(T.teamDevicesResponseSchema.safeParse({ devices: [] }).success).toBe(true);
    expect(T.teamDevicesResponseSchema.safeParse({ devices: Array.from({ length: 8 }, (_, i) => ({ deviceId: 'dEv_ice-000' + i, publicKey: KEY })) }).success).toBe(true);
    expect(T.teamDevicesResponseSchema.safeParse({ devices: Array.from({ length: 9 }, (_, i) => ({ deviceId: 'dEv_ice-000' + i, publicKey: KEY })) }).success).toBe(false);
    expect(T.teamDevicesResponseSchema.safeParse({ devices: [{ deviceId: DEVICE, publicKey: 'x' }] }).success).toBe(false);
  });
  it('a box is exactly 342 base64url characters', () => {
    expect(T.teamBoxSchema.safeParse(BOX).success).toBe(true);
    expect(T.teamBoxSchema.safeParse(b64(341)).success).toBe(false);
    expect(T.teamBoxSchema.safeParse(b64(343)).success).toBe(false);
    expect(T.teamBoxSchema.safeParse(b64(341) + '+').success).toBe(false);
    expect(T.teamBoxSchema.safeParse(b64(340) + '==').success).toBe(false);
    expect(T.teamBoxSchema.safeParse(b64(341) + ' ').success).toBe(false);
    expect(T.teamBoxSchema.safeParse('').success).toBe(false);
    expect(T.teamBoxSchema.safeParse(342).success).toBe(false);
    expect(T.teamBoxInSchema.safeParse(boxIn()).success).toBe(true);
    expect(T.teamBoxInSchema.safeParse({ ...boxIn(), userId: 'u1' }).success).toBe(false);
    expect(T.teamBoxInSchema.safeParse({ ...boxIn(), deviceId: 'short' }).success).toBe(false);
    expect(T.teamBoxInSchema.safeParse({ ...boxIn(), box: b64(300) }).success).toBe(false);
    expect(T.teamBoxInSchema.safeParse({ ...boxIn(), by: UUID }).success).toBe(false);
  });
  it('add member: a colleague, a member role, an optional ciphertext stage grant and 0..8 boxes that are all for that colleague', () => {
    expect(T.addTeamMemberBodySchema.safeParse({ userId: UUID, role: 'viewer', boxes: [] }).success).toBe(true);
    expect(T.addTeamMemberBodySchema.safeParse({ userId: UUID, role: 'contributor', stageGrant: b64(80), boxes: [boxIn(UUID, DEVICE), boxIn(UUID, DEVICE2)] }).success).toBe(true);
    expect(T.addTeamMemberBodySchema.safeParse({ userId: UUID, role: 'viewer', boxes: Array.from({ length: 8 }, (_, i) => boxIn(UUID, 'dEv_ice-000' + i)) }).success).toBe(true);
    // too many boxes
    expect(T.addTeamMemberBodySchema.safeParse({ userId: UUID, role: 'viewer', boxes: Array.from({ length: 9 }, (_, i) => boxIn(UUID, 'dEv_ice-000' + i)) }).success).toBe(false);
    // a box for another user
    expect(T.addTeamMemberBodySchema.safeParse({ userId: UUID, role: 'viewer', boxes: [boxIn(UUID2, DEVICE)] }).success).toBe(false);
    expect(T.addTeamMemberBodySchema.safeParse({ userId: UUID, role: 'viewer', boxes: [boxIn(UUID, DEVICE), boxIn(UUID2, DEVICE2)] }).success).toBe(false);
    // the shape of everything else
    expect(T.addTeamMemberBodySchema.safeParse({ userId: UUID, role: 'lead', boxes: [] }).success).toBe(false);
    expect(T.addTeamMemberBodySchema.safeParse({ userId: 'u1', role: 'viewer', boxes: [] }).success).toBe(false);
    expect(T.addTeamMemberBodySchema.safeParse({ userId: UUID, role: 'viewer', stageGrant: 'p:1,p:2', boxes: [] }).success).toBe(false);
    expect(T.addTeamMemberBodySchema.safeParse({ userId: UUID, role: 'viewer' }).success).toBe(false);
    expect(T.addTeamMemberBodySchema.safeParse({ userId: UUID, role: 'viewer', boxes: [], key: 'k' }).success).toBe(false);
    expect(T.addTeamMemberBodySchema.safeParse({ userId: UUID, role: 'viewer', boxes: [{ ...boxIn(), box: b64(100) }] }).success).toBe(false);
    expect(T.addTeamMemberResponseSchema.safeParse({ member: memberDto }).success).toBe(true);
    expect(T.addTeamMemberResponseSchema.safeParse({ member: { ...memberDto, keyReady: false } }).success).toBe(true);
    expect(T.addTeamMemberResponseSchema.safeParse({}).success).toBe(false);
  });
  it('store boxes: 1..40 boxes per call', () => {
    expect(T.putTeamBoxesBodySchema.safeParse({ boxes: [boxIn()] }).success).toBe(true);
    expect(T.putTeamBoxesBodySchema.safeParse({ boxes: Array.from({ length: 40 }, (_, i) => boxIn(UUID, 'dEv_ice-0' + String(i).padStart(3, '0'))) }).success).toBe(true);
    expect(T.putTeamBoxesBodySchema.safeParse({ boxes: Array.from({ length: 41 }, (_, i) => boxIn(UUID, 'dEv_ice-0' + String(i).padStart(3, '0'))) }).success).toBe(false);
    expect(T.putTeamBoxesBodySchema.safeParse({ boxes: [] }).success).toBe(false);
    expect(T.putTeamBoxesBodySchema.safeParse({}).success).toBe(false);
    expect(T.putTeamBoxesBodySchema.safeParse({ boxes: [boxIn(), { ...boxIn(), box: b64(10) }] }).success).toBe(false);
    // boxes of different people are fine in one call (a key holder locks the key for every member who is waiting)
    expect(T.putTeamBoxesBodySchema.safeParse({ boxes: [boxIn(UUID, DEVICE), boxIn(UUID2, DEVICE)] }).success).toBe(true);
    expect(T.putTeamBoxesResponseSchema.safeParse({ stored: 2 }).success).toBe(true);
    expect(T.putTeamBoxesResponseSchema.safeParse({ stored: -1 }).success).toBe(false);
    expect(T.putTeamBoxesResponseSchema.safeParse({ stored: 2, extra: 1 }).success).toBe(false);
  });
  it('"who still needs a box" carries a user, a device id and a public key', () => {
    expect(T.teamNeedsBoxSchema.safeParse({ userId: UUID, deviceId: DEVICE, publicKey: KEY }).success).toBe(true);
    expect(T.teamNeedsBoxSchema.safeParse({ userId: UUID, deviceId: DEVICE, publicKey: b64(10) }).success).toBe(false);
    expect(T.teamNeedsBoxSchema.safeParse({ userId: 'u1', deviceId: DEVICE, publicKey: KEY }).success).toBe(false);
    expect(T.teamNeedsBoxSchema.safeParse({ userId: UUID, deviceId: DEVICE, publicKey: KEY, box: BOX }).success).toBe(false);
  });
  it('the new DTO fields are optional (an older server and an older app still parse each other), and they are checked when present', () => {
    // old payloads
    expect(T.teamCaseDtoSchema.safeParse(caseDto).success).toBe(true);
    expect(T.teamMemberDtoSchema.safeParse(memberDto).success).toBe(true);
    expect(T.openTeamCaseResponseSchema.safeParse({ case: caseDto, role: 'lead', members: [memberDto], entries: [], more: false }).success).toBe(true);
    expect(T.listTeamCasesResponseSchema.safeParse({ led: [caseDto], joined: [caseDto] }).success).toBe(true);
    // new payloads
    expect(T.teamCaseDtoSchema.safeParse({ ...caseDto, box: BOX }).success).toBe(true);
    expect(T.teamCaseDtoSchema.safeParse({ ...caseDto, box: b64(100) }).success).toBe(false);
    expect(T.teamMemberDtoSchema.safeParse({ ...memberDto, keyReady: true }).success).toBe(true);
    expect(T.teamMemberDtoSchema.safeParse({ ...memberDto, keyReady: 'yes' }).success).toBe(false);
    const needs = { userId: UUID, deviceId: DEVICE, publicKey: KEY };
    expect(T.openTeamCaseResponseSchema.safeParse({ case: { ...caseDto, box: BOX }, role: 'lead', members: [{ ...memberDto, keyReady: false }], entries: [], more: false, needsBoxes: [needs] }).success).toBe(true);
    expect(T.openTeamCaseResponseSchema.safeParse({ case: caseDto, role: 'lead', members: [], entries: [], more: false, needsBoxes: [] }).success).toBe(true);
    expect(T.openTeamCaseResponseSchema.safeParse({ case: caseDto, role: 'lead', members: [], entries: [], more: false, needsBoxes: [{ ...needs, publicKey: 'x' }] }).success).toBe(false);
    expect(T.listTeamCasesResponseSchema.safeParse({ led: [{ ...caseDto, box: BOX }], joined: [] }).success).toBe(true);
  });
});

describe('the notices', () => {
  it('are seven notification types, and carry only teamCaseId, fromName, an optional kind and (mentions) an optional stageId', () => {
    expect([...T.TEAM_NOTICE_TYPES]).toEqual(['shared_joined', 'shared_activity', 'shared_removed', 'shared_invited', 'shared_turn', 'shared_mention', 'shared_suggested']);
    for (const t of T.TEAM_NOTICE_TYPES) expect(NOTIFICATION_TYPES).toContain(t);
    expect(T.teamNoticeDataSchema.safeParse({ teamCaseId: ID, fromName: 'Dr Sara' }).success).toBe(true);
    expect(T.teamNoticeDataSchema.safeParse({ teamCaseId: ID, fromName: 'Dr Sara', kind: 'comment' }).success).toBe(true);
    expect(T.teamNoticeDataSchema.safeParse({ teamCaseId: ID, fromName: 'Dr Sara', kind: 'chart' }).success).toBe(true);
    expect(T.teamNoticeDataSchema.safeParse({ teamCaseId: ID, fromName: 'Dr Sara', title: 'Ahmed root canal' }).success).toBe(false);
    expect(T.teamNoticeDataSchema.safeParse({ teamCaseId: ID, fromName: 'Dr Sara', stageId: 'p:1' }).success).toBe(true);
    expect(T.teamNoticeDataSchema.safeParse({ teamCaseId: ID, fromName: 'Dr Sara', stageId: 'x:abc' }).success).toBe(true);
    expect(T.teamNoticeDataSchema.safeParse({ teamCaseId: ID, fromName: 'Dr Sara', stageId: 'Root canal of Ahmed' }).success).toBe(false);
    expect(T.teamNoticeDataSchema.safeParse({ teamCaseId: ID, fromName: 'Dr Sara', stageId: '' }).success).toBe(false);
  });
});

describe('what team cases add to the other shared contracts', () => {
  it('the charge: kind team_case is cycle 1 / first only, legacy stays with the patient page', () => {
    const ok = (b: unknown) => chargeRequestSchema.safeParse(b).success;
    expect(ok({ caseRef: UUID, cycle: 1, reason: 'first', kind: 'team_case' })).toBe(true);
    expect(ok({ caseRef: UUID, cycle: 2, reason: 'photos_replaced', kind: 'team_case' })).toBe(false);
    expect(ok({ caseRef: UUID, cycle: 1, reason: 'window_expired', kind: 'team_case' })).toBe(false);
    expect(ok({ caseRef: UUID, cycle: 1, reason: 'first', kind: 'team_case', legacy: true })).toBe(false);
  });
  it('the owner setting rules.teamCaseFree: default 2, whole numbers 0..20, optional only in the PUT schema', () => {
    expect(DEFAULT_TEAM_CASE_FREE).toBe(2);
    const base = { countRule: 'export', offlineGraceDays: 14, pulseEveryMs: 20_000, patientPagesMax: 50, patientPageFree: 2, patientEngineFree: 3, videoFree: 1, shareLinksTrial: 2, shareLinksWallet: 3 } as const;
    for (const ok of [0, 2, 20]) expect(rulesSettingsSchema.safeParse({ ...base, teamCaseFree: ok }).success).toBe(true);
    for (const bad of [-1, 21, 2.5, '2', null, Number.NaN]) {
      const parsed = rulesSettingsSchema.safeParse({ ...base, teamCaseFree: bad });
      expect(parsed.success, String(bad)).toBe(false);
      if (!parsed.success) expect(parsed.error.issues[0]!.message).toBe('team_case_free_invalid');
    }
    expect(rulesSettingsSchema.safeParse(base).success).toBe(false);
    expect(rulesSettingsPutSchema.safeParse(base).success).toBe(true);
    expect(rulesSettingsPutSchema.safeParse({ ...base, teamCaseFree: 21 }).success).toBe(false);
  });
  it('the pulse may carry a team fingerprint, and an older server without it still parses', () => {
    const pulse = { build: 'x', prefs: 'a', profile: 'b', licence: 'c', bell: 'd', support: { unread: 0, enabled: true, whatsapp: null }, casesElsewhere: 0 };
    expect(pulseResponseSchema.safeParse(pulse).success).toBe(true);
    expect(pulseResponseSchema.safeParse({ ...pulse, team: '2:1790000000000:7' }).success).toBe(true);
    expect(pulseResponseSchema.safeParse({ ...pulse, team: '' }).success).toBe(false);
  });
  it('the usage words exist (each once)', () => {
    for (const f of ['team_share', 'team_invite', 'team_join', 'team_comment', 'team_suggest', 'team_decide', 'team_photo', 'team_export', 'team_stop']) {
      expect(FEATURES.filter((x) => x === f)).toHaveLength(1);
    }
  });
});

describe('the account lock contract', () => {
  const lock = { publicKey: 'A'.repeat(392), wrappedKey: 'B'.repeat(1662), salt: 'C'.repeat(22), iterations: 600_000 };
  it('accepts a well-formed lock and refuses bad shapes', async () => {
    const m = await import('./teamCase');
    expect(m.teamAccountLockSchema.safeParse(lock).success).toBe(true);
    expect(m.teamAccountResponseSchema.safeParse({ lock: null }).success).toBe(true);
    expect(m.teamAccountResponseSchema.safeParse({ lock }).success).toBe(true);
    for (const bad of [{ ...lock, salt: 'C'.repeat(21) }, { ...lock, wrappedKey: 'B'.repeat(1499) }, { ...lock, wrappedKey: 'B'.repeat(1661) + '=' }, { ...lock, iterations: 99_999 }, { ...lock, publicKey: 'A'.repeat(100) }, { ...lock, extra: 1 }]) {
      expect(m.teamAccountLockSchema.safeParse(bad).success).toBe(false);
    }
  });
  it('the reserved device id is a valid device id, and a case DTO may carry an account box', async () => {
    const m = await import('./teamCase');
    expect(m.TEAM_DEVICE_ID_RE.test(m.TEAM_ACCOUNT_DEVICE_ID)).toBe(true);
    expect(m.teamCaseDtoSchema.shape.accountBox.safeParse('D'.repeat(342)).success).toBe(true);
    expect(m.teamCaseDtoSchema.shape.accountBox.safeParse(undefined).success).toBe(true);
  });
});

describe('round 7: the team as a network', () => {
  it('has the agreed limits and error codes', () => {
    expect([T.TEAM_TURN_MAX_RECIPIENTS, T.TEAM_MENTIONS_MAX, T.TEAM_SUGGESTIONS_OPEN_MAX, T.TEAM_EMAIL_INVITES_LIVE_MAX, T.TEAM_EMAIL_INVITES_PER_DAY, T.TEAM_EMAIL_INVITE_DAYS]).toEqual([5, 5, 10, 20, 10, 14]);
    expect([T.TEAM_SUGGESTION_EXISTS, T.TEAM_SUGGESTIONS_FULL, T.TEAM_EMAIL_INVITES_FULL, T.TEAM_EMAIL_INVITE_DAILY]).toEqual(['team_suggestion_exists', 'team_suggestions_full', 'team_email_invites_full', 'team_email_invite_daily']);
    expect([...T.TEAM_SUGGESTION_STATUSES]).toEqual(['open', 'approved', 'declined']);
    expect([T.TEAM_EMAILS_PREF_KEY, T.TEAM_EMAILS_PREF_OFF]).toEqual(['teamEmails', 'false']);
  });

  it('turn: 1 to 5 different account ids, nothing else', () => {
    const ids = [UUID, UUID2, '3b2c1d0e-1111-4222-8333-444455556666', '4b2c1d0e-1111-4222-8333-444455556666', '5b2c1d0e-1111-4222-8333-444455556666'];
    expect(T.teamTurnBodySchema.safeParse({ userIds: [UUID] }).success).toBe(true);
    expect(T.teamTurnBodySchema.safeParse({ userIds: ids }).success).toBe(true);
    expect(T.teamTurnBodySchema.safeParse({ userIds: [...ids, '6b2c1d0e-1111-4222-8333-444455556666'] }).success).toBe(false);
    expect(T.teamTurnBodySchema.safeParse({ userIds: [] }).success).toBe(false);
    expect(T.teamTurnBodySchema.safeParse({ userIds: [UUID, UUID] }).success).toBe(false);
    expect(T.teamTurnBodySchema.safeParse({ userIds: ['u2'] }).success).toBe(false);
    expect(T.teamTurnBodySchema.safeParse({ userIds: [UUID], extra: 1 }).success).toBe(false);
    expect(T.teamTurnBodySchema.safeParse({}).success).toBe(false);
    expect(T.teamTurnResponseSchema.safeParse({ notified: 2 }).success).toBe(true);
    expect(T.teamTurnResponseSchema.safeParse({ notified: -1 }).success).toBe(false);
  });

  it('entries: mentions and stageId are optional (an old body is still valid) and checked when present', () => {
    const base = { id: ENTRY_ID, kind: 'comment', data: b64(60) };
    expect(T.appendTeamEntryBodySchema.safeParse(base).success).toBe(true);
    expect(T.appendTeamEntryBodySchema.safeParse({ ...base, mentions: [] }).success).toBe(true);
    expect(T.appendTeamEntryBodySchema.safeParse({ ...base, mentions: [UUID], stageId: 'p:1' }).success).toBe(true);
    expect(T.appendTeamEntryBodySchema.safeParse({ ...base, mentions: [UUID, UUID2] }).success).toBe(true);
    const six = Array.from({ length: 6 }, (_, i) => `${i}b2c1d0e-1111-4222-8333-444455556666`);
    expect(T.appendTeamEntryBodySchema.safeParse({ ...base, mentions: six.slice(0, 5) }).success).toBe(true);
    expect(T.appendTeamEntryBodySchema.safeParse({ ...base, mentions: six }).success).toBe(false);
    expect(T.appendTeamEntryBodySchema.safeParse({ ...base, mentions: [UUID, UUID] }).success).toBe(false);
    expect(T.appendTeamEntryBodySchema.safeParse({ ...base, mentions: ['Dr Sara'] }).success).toBe(false);
    expect(T.appendTeamEntryBodySchema.safeParse({ ...base, mentions: [UUID], stageId: 'Root canal' }).success).toBe(false);
  });

  it('suggest: exactly one of userId or email; the e-mail is trimmed, lower-cased and checked', () => {
    expect(T.teamSuggestionBodySchema.safeParse({ userId: UUID }).success).toBe(true);
    const mail = T.teamSuggestionBodySchema.safeParse({ email: '  Dr.Sara@Example.COM ' });
    expect(mail.success && mail.data).toEqual({ email: 'dr.sara@example.com' });
    expect(T.teamSuggestionBodySchema.safeParse({ userId: UUID, email: 'a@b.co' }).success).toBe(false);
    expect(T.teamSuggestionBodySchema.safeParse({}).success).toBe(false);
    expect(T.teamSuggestionBodySchema.safeParse({ userId: 'u2' }).success).toBe(false);
    expect(T.teamSuggestionBodySchema.safeParse({ email: 'not an email' }).success).toBe(false);
    expect(T.teamSuggestionBodySchema.safeParse({ email: 'a'.repeat(250) + '@b.co' }).success).toBe(false);
    expect(T.teamSuggestionBodySchema.safeParse({ userId: UUID, role: 'viewer' }).success).toBe(false);
    expect(T.teamSuggestionResponseSchema.safeParse({ id: UUID }).success).toBe(true);
    expect(T.teamSuggestionResponseSchema.safeParse({ id: 'x' }).success).toBe(false);
  });

  it('suggestion DTOs: a colleague (with optional directory words) or an e-mail', () => {
    const by = { userId: 'u2', name: 'Dr Nour' };
    const withUser = { id: UUID, by, target: { userId: 'u3', name: 'Dr Sara Adel', specialty: 'endo', governorate: 'cairo' }, createdAt: 5 };
    expect(T.teamSuggestionDtoSchema.safeParse(withUser).success).toBe(true);
    expect(T.teamSuggestionDtoSchema.safeParse({ ...withUser, target: { userId: 'u3', name: 'Dr Sara Adel' } }).success).toBe(true);
    expect(T.teamSuggestionDtoSchema.safeParse({ ...withUser, target: { userId: 'u3', name: 'Dr Sara Adel', specialty: null, governorate: null } }).success).toBe(true);
    expect(T.teamSuggestionDtoSchema.safeParse({ ...withUser, target: { email: 'sara@example.com' } }).success).toBe(true);
    expect(T.teamSuggestionDtoSchema.safeParse({ ...withUser, target: { email: 'sara@example.com', name: 'Sara' } }).success).toBe(false);
    expect(T.teamSuggestionDtoSchema.safeParse({ ...withUser, target: {} }).success).toBe(false);
    expect(T.teamSuggestionDtoSchema.safeParse({ ...withUser, by: { userId: 'u2' } }).success).toBe(false);
    expect(T.teamMySuggestionSchema.safeParse({ id: UUID, status: 'open' }).success).toBe(true);
    expect(T.teamMySuggestionSchema.safeParse({ id: UUID, status: 'pending' }).success).toBe(false);
    expect(T.declineTeamSuggestionResponseSchema.safeParse({ ok: true }).success).toBe(true);
  });

  it('e-mail invite: email + role, optional stageGrant and suggestionId; the answer is always { sent: true }', () => {
    expect(T.teamEmailInviteBodySchema.safeParse({ email: 'Sara@Example.com', role: 'contributor' }).success).toBe(true);
    const ok = T.teamEmailInviteBodySchema.safeParse({ email: ' SARA@example.com', role: 'viewer', stageGrant: b64(60), suggestionId: UUID });
    expect(ok.success && ok.data.email).toBe('sara@example.com');
    expect(T.teamEmailInviteBodySchema.safeParse({ email: 'sara@example.com' }).success).toBe(false);
    expect(T.teamEmailInviteBodySchema.safeParse({ email: 'sara@example.com', role: 'lead' }).success).toBe(false);
    expect(T.teamEmailInviteBodySchema.safeParse({ email: 'sara', role: 'viewer' }).success).toBe(false);
    expect(T.teamEmailInviteBodySchema.safeParse({ email: 'sara@example.com', role: 'viewer', stageGrant: 'plain stage text' }).success).toBe(false);
    expect(T.teamEmailInviteBodySchema.safeParse({ email: 'sara@example.com', role: 'viewer', suggestionId: 'x' }).success).toBe(false);
    expect(T.teamEmailInviteBodySchema.safeParse({ email: 'sara@example.com', role: 'viewer', key: 'secret' }).success).toBe(false);
    expect(T.teamEmailInviteResponseSchema.safeParse({ sent: true }).success).toBe(true);
    expect(T.teamEmailInviteResponseSchema.safeParse({ sent: true, hasAccount: false }).success).toBe(false);
    expect(T.teamEmailInviteResponseSchema.safeParse({ sent: false }).success).toBe(false);
    const dto = { id: UUID, email: 'sara@example.com', role: 'viewer', createdAt: 1, expiresAt: 2 };
    expect(T.teamEmailInviteDtoSchema.safeParse(dto).success).toBe(true);
    expect(T.teamEmailInviteDtoSchema.safeParse({ ...dto, stageGrant: b64(60) }).success).toBe(false);
    expect(T.revokeTeamEmailInviteResponseSchema.safeParse({ ok: true }).success).toBe(true);
  });

  it('member add: suggestionId is optional and must be a uuid', () => {
    expect(T.addTeamMemberBodySchema.safeParse({ userId: UUID, role: 'viewer', boxes: [], suggestionId: UUID2 }).success).toBe(true);
    expect(T.addTeamMemberBodySchema.safeParse({ userId: UUID, role: 'viewer', boxes: [], suggestionId: 'x' }).success).toBe(false);
  });

  it('the open answer carries suggestions, mySuggestions and emailInvites as OPTIONAL fields', () => {
    const open = { case: caseDto, role: 'lead', members: [memberDto], entries: [], more: false };
    expect(T.openTeamCaseResponseSchema.safeParse(open).success).toBe(true);
    const sug = { id: UUID, by: { userId: 'u2', name: 'Dr Nour' }, target: { email: 'sara@example.com' }, createdAt: 5 };
    const inv = { id: UUID2, email: 'sara@example.com', role: 'viewer', createdAt: 1, expiresAt: 2 };
    expect(T.openTeamCaseResponseSchema.safeParse({ ...open, suggestions: [sug], emailInvites: [inv] }).success).toBe(true);
    expect(T.openTeamCaseResponseSchema.safeParse({ ...open, role: 'contributor', mySuggestions: [{ id: UUID, status: 'declined' }] }).success).toBe(true);
    expect(T.openTeamCaseResponseSchema.safeParse({ ...open, suggestions: [{ ...sug, createdAt: 'x' }] }).success).toBe(false);
    expect(T.openTeamCaseResponseSchema.safeParse({ ...open, suggestions: Array.from({ length: 11 }, () => sug) }).success).toBe(false);
    expect(T.openTeamCaseResponseSchema.safeParse({ ...open, emailInvites: Array.from({ length: 21 }, () => inv) }).success).toBe(false);
  });
});

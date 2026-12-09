import { describe, expect, it } from 'vitest';
import { DRIVE_BEAT_MAX_CASES, LIVE_MIRROR_BURST, LIVE_MIRROR_PER_MINUTE, LIVE_NOTES_BURST, LIVE_NOTES_MAX_BOX_CHARS, LIVE_NOTES_PER_MINUTE, liveNotesSchema, LIVE_MIRROR_MAX_BOX_CHARS, LIVE_MIRROR_MAX_CHUNKS, LIVE_MIRROR_MAX_FRAME_CHARS, LIVE_PING_EVERY_MS, LIVE_TICKET_TTL_S, caseSignalSchema, driveBeatBodySchema, liveCaseSignalSchema, liveClientMessageSchema, liveMessageSchema, liveMirrorSchema, liveNudgeSchema, liveTicketResponseSchema } from './live.js';
import { PULSE_PART_NAMES } from './pulse.js';

describe('live line contract', () => {
  it('has the agreed constants', () => {
    expect(LIVE_PING_EVERY_MS).toBe(25_000);
    expect(LIVE_TICKET_TTL_S).toBe(60);
  });

  it('accepts hello and changed messages for every pulse part', () => {
    expect(liveMessageSchema.safeParse({ type: 'hello', at: 1, everyMs: 300_000 }).success).toBe(true);
    for (const part of PULSE_PART_NAMES) expect(liveMessageSchema.safeParse({ type: 'changed', part, at: 5 }).success).toBe(true);
  });

  it('hello may carry the id of the running deployment (build), and nothing odd', () => {
    expect(liveMessageSchema.safeParse({ type: 'hello', at: 1, everyMs: 300_000, build: '71c7232a-mgq8x1k2' }).success).toBe(true);
    expect(liveMessageSchema.safeParse({ type: 'hello', at: 1, everyMs: 300_000, build: '' }).success).toBe(false);
    expect(liveMessageSchema.safeParse({ type: 'hello', at: 1, everyMs: 300_000, build: 'x'.repeat(81) }).success).toBe(false);
    expect(liveMessageSchema.safeParse({ type: 'hello', at: 1, everyMs: 300_000, build: 5 }).success).toBe(false);
  });

  it('refuses a part that is not a pulse part, and an unknown message type', () => {
    expect(liveMessageSchema.safeParse({ type: 'changed', part: 'cases', at: 5 }).success).toBe(false);
    expect(liveMessageSchema.safeParse({ type: 'removed', at: 5 }).success).toBe(false);
  });

  it('a nudge is a part and a time and nothing else', () => {
    expect(liveNudgeSchema.safeParse({ part: 'bell', at: 1 }).success).toBe(true);
    expect(liveNudgeSchema.safeParse({ part: 'bell', at: 1, caseId: 'x' }).success).toBe(false);
  });

  it('the Drive notice body: case codes with times (at most 20), a library flag and a device id, nothing else', () => {
    const code = '3b1f2c4e-5d6a-4b7c-8d9e-0f1a2b3c4d5e';
    expect(driveBeatBodySchema.safeParse({}).success).toBe(true);
    expect(driveBeatBodySchema.safeParse({ cases: [{ code, at: 5 }], library: true, from: 'abcdef123456' }).success).toBe(true);
    expect(driveBeatBodySchema.safeParse({ cases: Array.from({ length: DRIVE_BEAT_MAX_CASES }, () => ({ code, at: 1 })) }).success).toBe(true);
    expect(driveBeatBodySchema.safeParse({ cases: Array.from({ length: DRIVE_BEAT_MAX_CASES + 1 }, () => ({ code, at: 1 })) }).success).toBe(false);
    expect(driveBeatBodySchema.safeParse({ cases: [{ code: 'case-1', at: 5 }] }).success).toBe(false);
    expect(driveBeatBodySchema.safeParse({ cases: [{ code, at: 5, name: 'x' }] }).success).toBe(false);
    expect(driveBeatBodySchema.safeParse({ cases: [{ code, at: 5 }], patient: 'x' }).success).toBe(false);
    expect(driveBeatBodySchema.safeParse({ from: 'has space' }).success).toBe(false);
    expect(driveBeatBodySchema.safeParse({ library: 1 }).success).toBe(false);
  });

  it("a changed message may carry the same three optional fields; an older app's message (without them) and a newer one (with more) both still parse", () => {
    const code = '3b1f2c4e-5d6a-4b7c-8d9e-0f1a2b3c4d5e';
    expect(liveMessageSchema.safeParse({ type: 'changed', part: 'drive', at: 1 }).success).toBe(true);
    const full = liveMessageSchema.parse({ type: 'changed', part: 'drive', at: 1, cases: [{ code, at: 5 }], library: true, from: 'abcdef123456', future: 'x' });
    expect(full).toEqual({ type: 'changed', part: 'drive', at: 1, cases: [{ code, at: 5 }], library: true, from: 'abcdef123456' });
    // A newer server's extra field inside a case is stripped, not fatal.
    expect(liveMessageSchema.safeParse({ type: 'changed', part: 'drive', at: 1, cases: [{ code, at: 5, extra: 1 }] }).success).toBe(true);
    // The internal nudge to the object stays strict.
    expect(liveNudgeSchema.safeParse({ part: 'drive', at: 1, cases: [{ code, at: 5 }], library: true, from: 'abcdef123456' }).success).toBe(true);
    expect(liveNudgeSchema.safeParse({ part: 'drive', at: 1, cases: [{ code, at: 5, name: 'x' }] }).success).toBe(false);
  });

  it('checks the ticket answer and the identify message', () => {
    expect(liveTicketResponseSchema.safeParse({ ticket: 'a'.repeat(43), expiresAt: 10 }).success).toBe(true);
    expect(liveTicketResponseSchema.safeParse({ ticket: 'short', expiresAt: 10 }).success).toBe(false);
    expect(liveClientMessageSchema.safeParse({ type: 'identify', deviceId: 'abc-123_X' }).success).toBe(true);
    expect(liveClientMessageSchema.safeParse({ type: 'identify', deviceId: 'has space' }).success).toBe(false);
  });

  it('a removal signal is a case code, one of three words and a time (and the sender, going out)', () => {
    const code = '3b1f2c4e-5d6a-4b7c-8d9e-0f1a2b3c4d5e';
    for (const action of ['trashed', 'restored', 'deleted']) {
      expect(caseSignalSchema.safeParse({ code, action, at: 5 }).success).toBe(true);
      expect(liveMessageSchema.safeParse({ type: 'case', code, action, at: 5 }).success).toBe(true);
      expect(liveMessageSchema.safeParse({ type: 'case', code, action, at: 5, from: 'dev1234abcd' }).success).toBe(true);
    }
    expect(caseSignalSchema.safeParse({ code: 'case-1', action: 'trashed', at: 5 }).success).toBe(false);
    expect(caseSignalSchema.safeParse({ code, action: 'archived', at: 5 }).success).toBe(false);
    expect(caseSignalSchema.safeParse({ code, action: 'trashed', at: -1 }).success).toBe(false);
    expect(caseSignalSchema.safeParse({ code, action: 'trashed', at: 5, name: 'Mona' }).success).toBe(false);
    expect(liveCaseSignalSchema.safeParse({ code, action: 'trashed', at: 5, from: null }).success).toBe(true);
    expect(liveCaseSignalSchema.safeParse({ code, action: 'trashed', at: 5 }).success).toBe(false);
  });
});

describe('the instant mirror message', () => {
  const code = '3b1f2c4e-5d6a-4b7c-8d9e-0f1a2b3c4d5e';
  const ok = { type: 'mirror', box: 'QUJD-_xyz0123', code, at: 1_900_000_000_123, from: 'abcdef123456' };

  it('the frame cap leaves room for the biggest box and the chunk limit is four', () => {
    expect(LIVE_MIRROR_MAX_CHUNKS).toBe(4);
    expect(LIVE_MIRROR_MAX_FRAME_CHARS).toBe(262_144);
    expect(JSON.stringify({ ...ok, box: 'A'.repeat(LIVE_MIRROR_MAX_BOX_CHARS), n: [3, 4], id: 'AbCdEf12_-xyAbCdEf12_-xy' }).length).toBeLessThan(LIVE_MIRROR_MAX_FRAME_CHARS);
  });

  it('a device may send it; it is strict, so nothing else can ride along', () => {
    expect(liveClientMessageSchema.safeParse(ok).success).toBe(true);
    expect(liveMirrorSchema.safeParse({ ...ok, n: [0, 2], id: 'AbCdEf12_-xy' }).success).toBe(true);
    expect(liveMirrorSchema.safeParse({ ...ok, name: 'Mona' }).success).toBe(false);
    expect(liveMirrorSchema.safeParse({ ...ok, code: 'case-1' }).success).toBe(false);
    expect(liveMirrorSchema.safeParse({ ...ok, box: 'has space' }).success).toBe(false);
    expect(liveMirrorSchema.safeParse({ ...ok, box: 'A'.repeat(LIVE_MIRROR_MAX_BOX_CHARS + 1) }).success).toBe(false);
    expect(liveMirrorSchema.safeParse({ ...ok, from: 'has space' }).success).toBe(false);
  });

  it('the chunk fields come together, count from 0 and never exceed four parts', () => {
    expect(liveMirrorSchema.safeParse({ ...ok, n: [0, 2] }).success).toBe(false);
    expect(liveMirrorSchema.safeParse({ ...ok, id: 'AbCdEf12_-xy' }).success).toBe(false);
    expect(liveMirrorSchema.safeParse({ ...ok, n: [2, 2], id: 'AbCdEf12_-xy' }).success).toBe(false);
    expect(liveMirrorSchema.safeParse({ ...ok, n: [0, 5], id: 'AbCdEf12_-xy' }).success).toBe(false);
    expect(liveMirrorSchema.safeParse({ ...ok, n: [0, 1], id: 'AbCdEf12_-xy' }).success).toBe(false);
    expect(liveMirrorSchema.safeParse({ ...ok, n: [3, 4], id: 'AbCdEf12_-xy' }).success).toBe(true);
  });

  it('a device receives it (a newer server may add fields), and the hello may say the server relays it', () => {
    expect(liveMessageSchema.safeParse(ok).success).toBe(true);
    expect(liveMessageSchema.safeParse({ ...ok, future: 1 }).success).toBe(true);
    expect(liveMessageSchema.safeParse({ ...ok, n: [0, 2] }).success).toBe(false);
    expect(liveMessageSchema.safeParse({ type: 'hello', at: 1, everyMs: 300_000, mirror: true }).success).toBe(true);
    expect(liveMessageSchema.safeParse({ type: 'hello', at: 1, everyMs: 300_000 }).success).toBe(true); // (an older server)
  });

  it('identify is unchanged and an unknown client message type is refused by the schema (the server ignores it, see the object)', () => {
    expect(liveClientMessageSchema.safeParse({ type: 'identify', deviceId: 'abc' }).success).toBe(true);
    expect(liveClientMessageSchema.safeParse({ type: 'future' }).success).toBe(false);
  });
});

describe('the change-notes message', () => {
  const code = '3b1f2c4e-5d6a-4b7c-8d9e-0f1a2b3c4d5e';
  const ok = { type: 'notes', box: 'QUJD-_xyz0123', code, from: 'abcdef123456', first: 7, last: 9 };

  it('has room for its biggest box in one frame, and limits of its own', () => {
    expect(JSON.stringify({ ...ok, box: 'A'.repeat(LIVE_NOTES_MAX_BOX_CHARS) }).length).toBeLessThan(LIVE_MIRROR_MAX_FRAME_CHARS);
    expect(LIVE_NOTES_PER_MINUTE).toBeGreaterThan(LIVE_MIRROR_PER_MINUTE);
    expect(LIVE_NOTES_BURST).toBeGreaterThan(LIVE_MIRROR_BURST);
  });

  it('a device may send it; it is strict, so nothing else can ride along', () => {
    expect(liveClientMessageSchema.safeParse(ok).success).toBe(true);
    expect(liveNotesSchema.safeParse(ok).success).toBe(true);
    expect(liveNotesSchema.safeParse({ ...ok, first: 9, last: 9 }).success).toBe(true);
    for (const bad of [{ patient: 'Mona' }, { code: 'case-1' }, { box: '' }, { box: 'has space' }, { box: 'A'.repeat(LIVE_NOTES_MAX_BOX_CHARS + 1) }, { from: 'has space' }, { first: 0 }, { first: 10, last: 9 }, { first: 1.5 }, { last: -1 }]) {
      expect(liveNotesSchema.safeParse({ ...ok, ...bad }).success, JSON.stringify(bad)).toBe(false);
    }
    expect(liveNotesSchema.safeParse({ ...ok, first: undefined }).success).toBe(false);
  });

  it('a device receives it (a newer server may add fields), and the hello may say the server relays it', () => {
    expect(liveMessageSchema.safeParse(ok).success).toBe(true);
    expect(liveMessageSchema.safeParse({ ...ok, future: 1 }).success).toBe(true);
    expect(liveMessageSchema.safeParse({ ...ok, first: 5, last: 2 }).success).toBe(false);
    expect(liveMessageSchema.safeParse({ type: 'hello', at: 1, everyMs: 300_000, mirror: true, notes: true }).success).toBe(true);
    expect(liveMessageSchema.safeParse({ type: 'hello', at: 1, everyMs: 300_000, mirror: true }).success).toBe(true); // (an older server)
    expect(liveMessageSchema.safeParse({ type: 'hello', at: 1, everyMs: 300_000, notes: 'yes' }).success).toBe(false);
  });
});

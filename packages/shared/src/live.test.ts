import { describe, expect, it } from 'vitest';
import { DRIVE_BEAT_MAX_CASES, LIVE_PING_EVERY_MS, LIVE_TICKET_TTL_S, caseSignalSchema, driveBeatBodySchema, liveCaseSignalSchema, liveClientMessageSchema, liveMessageSchema, liveNudgeSchema, liveTicketResponseSchema } from './live.js';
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

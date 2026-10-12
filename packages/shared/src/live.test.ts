import { describe, expect, it } from 'vitest';
import { LIVE_PING_EVERY_MS, LIVE_TICKET_TTL_S, liveClientMessageSchema, liveMessageSchema, liveNudgeSchema, liveTicketResponseSchema } from './live.js';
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

  it('checks the ticket answer and the identify message', () => {
    expect(liveTicketResponseSchema.safeParse({ ticket: 'a'.repeat(43), expiresAt: 10 }).success).toBe(true);
    expect(liveTicketResponseSchema.safeParse({ ticket: 'short', expiresAt: 10 }).success).toBe(false);
    expect(liveClientMessageSchema.safeParse({ type: 'identify', deviceId: 'abc-123_X' }).success).toBe(true);
    expect(liveClientMessageSchema.safeParse({ type: 'identify', deviceId: 'has space' }).success).toBe(false);
  });
});

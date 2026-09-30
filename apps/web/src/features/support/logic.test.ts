// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { SupportMessageDto } from '@casecapture/shared';
import { canSend, dayLabelOf, groupMessages, isHistoryComplete, lastMessageId, localDayKey, mergeMessages, nextPollDelay, revealDelay, shouldShowLocalGreeting, showCounter, unreadBadge, visiblePending } from './logic';

const msg = (id: number, sender: SupportMessageDto['sender'], iso: string, extra: Partial<SupportMessageDto> = {}): SupportMessageDto => ({
  id,
  sender,
  authorName: null,
  body: `m${id}`,
  kind: 'text',
  options: null,
  botKey: null,
  clientId: null,
  createdAt: iso,
  ...extra,
});

describe('poll rhythm', () => {
  it('polls every 4 s while active, every 15 s after two idle minutes, never while hidden', () => {
    expect(nextPollDelay({ hidden: false, idleMs: 0 })).toBe(4000);
    expect(nextPollDelay({ hidden: false, idleMs: 119_999 })).toBe(4000);
    expect(nextPollDelay({ hidden: false, idleMs: 120_000 })).toBe(15_000);
    expect(nextPollDelay({ hidden: true, idleMs: 0 })).toBeNull();
  });
  it('backs off after failures, at most one minute', () => {
    expect(nextPollDelay({ hidden: false, idleMs: 0, failures: 1 })).toBe(8000);
    expect(nextPollDelay({ hidden: false, idleMs: 0, failures: 3 })).toBe(32_000);
    expect(nextPollDelay({ hidden: false, idleMs: 0, failures: 10 })).toBe(60_000);
    expect(nextPollDelay({ hidden: false, idleMs: 200_000, failures: 4 })).toBe(60_000);
  });
  it('typing dots show 600 to 1200 ms', () => {
    expect(revealDelay(0)).toBe(600);
    expect(revealDelay(1)).toBe(1200);
    expect(revealDelay(0.5)).toBe(900);
    expect(revealDelay(-3)).toBe(600);
    expect(revealDelay(9)).toBe(1200);
  });
});

describe('merging and pending', () => {
  it('merges without duplicates, in id order, newest copy wins', () => {
    const a = [msg(1, 'user', '2026-09-30T10:00:00Z'), msg(3, 'bot', '2026-09-30T10:01:00Z')];
    const b = [msg(2, 'staff', '2026-09-30T10:00:30Z'), msg(3, 'bot', '2026-09-30T10:01:00Z', { body: 'updated' })];
    const merged = mergeMessages(a, b);
    expect(merged.map((m) => m.id)).toEqual([1, 2, 3]);
    expect(merged[2]!.body).toBe('updated');
    expect(lastMessageId(merged)).toBe(3);
    expect(lastMessageId([])).toBeUndefined();
  });
  it('an unsent message the server already returned is not shown twice', () => {
    const pending = [
      { clientId: 'c1', body: 'hi', createdAt: '2026-09-30T10:00:00Z', status: 'sending' as const },
      { clientId: 'c2', body: 'yo', createdAt: '2026-09-30T10:00:01Z', status: 'failed' as const },
    ];
    expect(visiblePending(pending, [msg(1, 'user', '2026-09-30T10:00:00Z', { clientId: 'c1' })]).map((p) => p.clientId)).toEqual(['c2']);
  });
});

describe('greeting and composer rules', () => {
  it('local greeting only when the full history has no greeting', () => {
    expect(shouldShowLocalGreeting([], true)).toBe(true);
    expect(shouldShowLocalGreeting([], false)).toBe(false);
    expect(shouldShowLocalGreeting([msg(1, 'bot', '2026-09-30T10:00:00Z', { botKey: 'greeting' })], true)).toBe(false);
    expect(shouldShowLocalGreeting([msg(1, 'user', '2026-09-30T10:00:00Z')], true)).toBe(true);
    expect(isHistoryComplete(99)).toBe(true);
    expect(isHistoryComplete(100)).toBe(false);
  });
  it('send rules: online, non-empty, at most 2000 characters, not while sending', () => {
    expect(canSend('hi', { online: true })).toBe(true);
    expect(canSend('   ', { online: true })).toBe(false);
    expect(canSend('hi', { online: false })).toBe(false);
    expect(canSend('x'.repeat(2000), { online: true })).toBe(true);
    expect(canSend('x'.repeat(2001), { online: true })).toBe(false);
    expect(canSend('hi', { online: true, sending: true })).toBe(false);
  });
  it('counter shows near the limit; badge caps at 9+', () => {
    expect(showCounter(1799)).toBe(false);
    expect(showCounter(1800)).toBe(true);
    expect(unreadBadge(3)).toBe('3');
    expect(unreadBadge(12)).toBe('9+');
  });
});

describe('grouping', () => {
  it('groups by day and by sender within five minutes', () => {
    // local noon avoids any time-zone day flip
    const d = (day: number, h: number, m = 0) => new Date(2026, 8, day, h, m).toISOString();
    const days = groupMessages([
      msg(1, 'user', d(29, 12)),
      msg(2, 'user', d(29, 12, 2)),
      msg(3, 'bot', d(29, 12, 3)),
      msg(4, 'user', d(29, 12, 20)),
      msg(5, 'staff', d(30, 10), { authorName: 'Sara' }),
      msg(6, 'staff', d(30, 10, 1), { authorName: 'Omar' }),
    ]);
    expect(days.map((x) => x.key)).toEqual(['2026-09-29', '2026-09-30']);
    expect(days[0]!.clusters.map((c) => [c.sender, c.messages.map((m) => m.id)])).toEqual([['user', [1, 2]], ['bot', [3]], ['user', [4]]]);
    expect(days[1]!.clusters.map((c) => [c.authorName, c.messages.map((m) => m.id)])).toEqual([['Sara', [5]], ['Omar', [6]]]);
    expect(groupMessages([])).toEqual([]);
  });
  it('day labels: today, yesterday, then the date', () => {
    const now = new Date(2026, 8, 30, 15, 0);
    expect(dayLabelOf('2026-09-30', now)).toEqual({ kind: 'today' });
    expect(dayLabelOf('2026-09-29', now)).toEqual({ kind: 'yesterday' });
    const older = dayLabelOf('2026-09-01', now);
    expect(older.kind).toBe('date');
    expect(localDayKey(new Date(2026, 8, 1, 12).toISOString())).toBe('2026-09-01');
  });
});

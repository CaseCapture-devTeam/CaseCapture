import { describe, expect, it } from 'vitest';
import { AUTO_CHECKS } from '@casecapture/shared';
import type { AutoDecision } from '@/features/billing/autoDecision';
import { agoText, autoLabelOf, canUndoAuto, failedChecks, remainingText } from './rechargeLogic';

const d = (mode: AutoDecision['mode'], outcome: AutoDecision['outcome'], failed: AutoDecision['checks'][number]['id'][] = []): AutoDecision => ({
  mode,
  outcome,
  at: 1,
  checks: AUTO_CHECKS.map((id) => ({ id, ok: !failed.includes(id) })),
});

describe('autoLabelOf', () => {
  it('maps every decision to one label', () => {
    expect(autoLabelOf({ auto: d('live', 'approve') })).toMatchObject({ kind: 'auto', tone: 'ok', failed: [] });
    expect(autoLabelOf({ auto: d('live', 'hold', ['amount', 'history']) })).toMatchObject({ kind: 'for_you', tone: 'warn', failed: ['amount', 'history'] });
    expect(autoLabelOf({ auto: d('live', 'hold', ['cap']) })).toMatchObject({ kind: 'for_you' });
    expect(autoLabelOf({ auto: d('live', 'hold', ['ref_unused']) })).toMatchObject({ kind: 'suspicious', tone: 'danger' });
    expect(autoLabelOf({ auto: d('live', 'hold', ['sender', 'image_unique']) })).toMatchObject({ kind: 'suspicious' });
    expect(autoLabelOf({ auto: d('dry_run', 'approve') })).toMatchObject({ kind: 'would_approve', tone: 'neutral' });
    expect(autoLabelOf({ auto: d('dry_run', 'hold', ['ref_unused']) })).toMatchObject({ kind: 'would_hold', tone: 'neutral' });
  });
  it('a picture that looks edited is a hold for the owner to look at, never an auto approval; the other new checks hold too', () => {
    expect(autoLabelOf({ auto: d('live', 'hold', ['unedited']) })).toMatchObject({ kind: 'suspicious', failed: ['unedited'] });
    expect(autoLabelOf({ auto: d('live', 'hold', ['method']) })).toMatchObject({ kind: 'for_you', failed: ['method'] });
    expect(autoLabelOf({ auto: d('live', 'hold', ['status']) })).toMatchObject({ kind: 'for_you', failed: ['status'] });
  });
  it('an old stored decision with only the first eight checks still gets its label', () => {
    const old: AutoDecision = { mode: 'dry_run', outcome: 'hold', at: 1, checks: (['amount', 'receiver', 'ref_unused', 'image_unique', 'recent', 'sender', 'history', 'cap'] as const).map((id) => ({ id, ok: id !== 'amount' })) };
    expect(autoLabelOf({ auto: old })).toMatchObject({ kind: 'would_hold', failed: ['amount'] });
  });
  it('has no label only when the system made no decision at all', () => {
    expect(autoLabelOf({})).toBeNull();
    expect(autoLabelOf({ auto: null })).toBeNull();
    expect(failedChecks(undefined)).toEqual([]);
  });
  it('a method whose automatic approval is off is labelled "manual" (neutral), and its failed checks are still listed', () => {
    expect(autoLabelOf({ auto: d('off', 'hold') })).toMatchObject({ kind: 'manual', tone: 'neutral', failed: [] });
    expect(autoLabelOf({ auto: d('off', 'hold', ['amount', 'ref_unused']) })).toMatchObject({ kind: 'manual', tone: 'neutral', failed: ['amount', 'ref_unused'] });
  });
  it('shows "Not read" when the AI reader failed, instead of a list of unchecked reasons', () => {
    const ai = { v: 1 as const, provider: 'none', ms: 0, at: 1, ok: false as const, reason: 'disabled' as const, issues: [], extra: {} };
    expect(autoLabelOf({ auto: d('dry_run', 'hold', [...AUTO_CHECKS]), ai })).toMatchObject({ kind: 'not_read', tone: 'neutral', failed: [] });
  });
});

describe('undo window', () => {
  const NOW = 1_800_000_000_000;
  it('is open for an approved request until undoUntil (an ISO text or milliseconds)', () => {
    expect(canUndoAuto({ status: 'approved', undoUntil: new Date(NOW + 1000).toISOString() }, NOW)).toBe(true);
    expect(canUndoAuto({ status: 'approved', undoUntil: NOW + 1000 }, NOW)).toBe(true);
    expect(canUndoAuto({ status: 'approved', undoUntil: NOW - 1 }, NOW)).toBe(false);
    expect(canUndoAuto({ status: 'approved', undoUntil: null }, NOW)).toBe(false);
    expect(canUndoAuto({ status: 'pending', undoUntil: NOW + 1000 }, NOW)).toBe(false);
  });
  it('says the biggest whole unit left, in both languages', () => {
    expect(remainingText(2.5 * 86_400_000, 'en')).toBe('2 days');
    expect(remainingText(5.9 * 3_600_000, 'en')).toBe('5 hours');
    expect(remainingText(30_000, 'en')).toBe('1 minute');
    expect(remainingText(3 * 86_400_000, 'ar')).toMatch(/[٠-٩]|3/);
    expect(remainingText(3 * 86_400_000, 'ar')).toMatch(/[؀-ۿ]/);
  });
  it('says how long ago', () => {
    expect(agoText(1_000_000 - 120_000, 'en', 1_000_000)).toBe('2 minutes ago');
  });
});

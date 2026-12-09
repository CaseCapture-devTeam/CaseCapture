import { describe, expect, it } from 'vitest';
import { CASE_VIDEO_CLEAN_WALLET_CYCLE, CASE_VIDEO_FORMATS, CASE_VIDEO_FREE_DEFAULT, CASE_VIDEO_WALLET_CYCLE, chargeRequestSchema, DEFAULT_VIDEO_FREE, rulesSettingsPutSchema, rulesSettingsSchema, syncEventSchema } from './index.js';

const UUID = '0b0b6a1e-5c0c-4f6e-9a55-1c2d3e4f5a6b';
const ok = (body: unknown) => chargeRequestSchema.safeParse(body).success;

describe('the case video contracts', () => {
  it('the first video is free by default, the wallet row has its own cycle, there are two shapes', () => {
    expect(CASE_VIDEO_FREE_DEFAULT).toBe(1);
    expect(DEFAULT_VIDEO_FREE).toBe(1);
    expect(CASE_VIDEO_WALLET_CYCLE).toBe(-2);
    expect([...CASE_VIDEO_FORMATS]).toEqual(['story', 'square', 'wide']);
  });

  it('removing the CaseCapture line is its own charge: cycle 1, reason first, the wallet row has a cycle of its own', () => {
    expect(CASE_VIDEO_CLEAN_WALLET_CYCLE).toBe(-3);
    expect(new Set([1, 0, -1, CASE_VIDEO_WALLET_CYCLE, CASE_VIDEO_CLEAN_WALLET_CYCLE]).size).toBe(5);
    expect(ok({ caseRef: UUID, cycle: 1, reason: 'first', kind: 'video_clean' })).toBe(true);
    expect(ok({ caseRef: UUID, cycle: 2, reason: 'window_expired', kind: 'video_clean' })).toBe(false);
    expect(ok({ caseRef: UUID, cycle: 1, reason: 'first', kind: 'video_clean', legacy: true })).toBe(false);
    expect(ok({ caseRef: UUID, cycle: 1, reason: 'first', kind: 'video_clean', free: true })).toBe(false);
  });

  it('a video charge is cycle 1, reason first, no legacy flag, no extra keys', () => {
    expect(ok({ caseRef: UUID, cycle: 1, reason: 'first', kind: 'video' })).toBe(true);
    expect(ok({ caseRef: UUID, cycle: 2, reason: 'window_expired', kind: 'video' })).toBe(false);
    expect(ok({ caseRef: UUID, cycle: 2, reason: 'photos_replaced', kind: 'video' })).toBe(false);
    expect(ok({ caseRef: UUID, cycle: 1, reason: 'first', kind: 'video', legacy: true })).toBe(false);
    expect(ok({ caseRef: UUID, cycle: 1, reason: 'first', kind: 'video', title: 'x' })).toBe(false);
    expect(ok({ caseRef: 'nope', cycle: 1, reason: 'first', kind: 'video' })).toBe(false);
  });

  it('the owner setting rules.videoFree: default 1, whole numbers 0..20, optional only in the PUT schema', () => {
    const base = { countRule: 'export', offlineGraceDays: 14, pulseEveryMs: 20_000, patientPagesMax: 50, patientPageFree: 2, patientEngineFree: 3, teamCaseFree: 2, shareLinksTrial: 2, shareLinksWallet: 3 } as const;
    for (const good of [0, 1, 20]) expect(rulesSettingsSchema.safeParse({ ...base, videoFree: good }).success).toBe(true);
    for (const bad of [-1, 21, 1.5, '1', null, Number.NaN]) {
      const parsed = rulesSettingsSchema.safeParse({ ...base, videoFree: bad });
      expect(parsed.success, String(bad)).toBe(false);
      if (!parsed.success) expect(parsed.error.issues[0]!.message).toBe('video_free_invalid');
    }
    expect(rulesSettingsSchema.safeParse(base).success).toBe(false);
    expect(rulesSettingsPutSchema.safeParse(base).success).toBe(true);
    expect(rulesSettingsPutSchema.safeParse({ ...base, videoFree: 21 }).success).toBe(false);
  });

  it('the studio events are plain feature words, one per look, and carry no case, patient or text', () => {
    const event = (feature: string, extra: object = {}) => syncEventSchema.safeParse({ id: UUID, type: 'feature_used', at: 1_800_000_000_000, data: { feature, ...extra } });
    for (const f of ['case_video_studio_open', 'case_video_style_clean', 'case_video_style_bold', 'case_video_style_elegant', 'case_video_style_warm', 'case_video_clean']) expect(event(f).success, f).toBe(true);
    expect(event('case_video_style_neon').success).toBe(false);
    expect(event('case_video_style_clean', { caseId: UUID }).success).toBe(false);
  });

  it('the two case video events are plain feature words and carry no case, patient or text', () => {
    const event = (feature: string, extra: object = {}) => syncEventSchema.safeParse({ id: UUID, type: 'feature_used', at: 1_800_000_000_000, data: { feature, ...extra } });
    expect(event('case_video_made').success).toBe(true);
    expect(event('case_video_shared').success).toBe(true);
    expect(event('case_video_made', { patientName: 'x' }).success).toBe(false);
  });
});

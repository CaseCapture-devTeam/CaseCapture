import { describe, expect, it } from 'vitest';
import { syncEventSchema, syncRequestSchema } from './events.js';

const ID = '3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b';
const CASE = '7a1e2d3c-4b5a-4c6d-8e9f-0a1b2c3d4e5f';
const AT = 1_780_000_000_000;

const ev = (type: string, data: unknown, extra: object = {}) => ({ id: ID, type, at: AT, data, ...extra });

describe('syncEventSchema', () => {
  it('accepts every allowed event type', () => {
    const good = [
      ev('app_opened', {}),
      ev('case_created', { caseId: CASE, specialty: 'ortho', caseTypeIndex: 2 }),
      ev('case_exported', { caseId: CASE, specialty: 'endo', caseTypeIndex: 0, formats: ['pptx', 'pdf'], slideCount: 12, photoCount: 30 }),
      ev('case_counted', { caseId: CASE, specialty: 'ortho' }),
      ev('case_deleted', { caseId: CASE }),
      ev('case_status_changed', { caseId: CASE, status: 'completed' }),
      ev('feature_used', { feature: 'ocr' }),
      ev('feature_used', { feature: 'drive_backup' }),
      ev('feature_used', { feature: 'template', specialty: 'perio' }),
      ev('feature_used', { feature: 'photo_edit', specialty: 'ortho' }),
      ev('feature_used', { feature: 'before_after' }),
      ev('feature_used', { feature: 'clinical_widget', specialty: 'ortho' }),
      ev('feature_used', { feature: 'specialty_template', specialty: 'ortho' }),
      ev('feature_used', { feature: 'drive_export_save', specialty: 'ortho' }),
      ev('feature_used', { feature: 'share_link', specialty: 'ortho' }),
      ev('feature_used', { feature: 'share_link' }),
    ];
    for (const e of good) expect(syncEventSchema.safeParse(e).success, JSON.stringify(e)).toBe(true);
  });

  it('rejects unknown keys in data and in the envelope', () => {
    expect(syncEventSchema.safeParse(ev('case_deleted', { caseId: CASE, patientName: 'x' })).success).toBe(false);
    expect(syncEventSchema.safeParse(ev('app_opened', { note: 'x' })).success).toBe(false);
    expect(syncEventSchema.safeParse(ev('app_opened', {}, { extra: 1 })).success).toBe(false);
  });

  it('lets a clinical widget be counted by feature and specialty only, never by which widget or what it holds', () => {
    expect(syncEventSchema.safeParse(ev('feature_used', { feature: 'clinical_widget' })).success).toBe(true);
    for (const extra of [{ widget: 'ceph' }, { widgetId: 'teeth' }, { value: 'SNA 86' }, { sna: 86 }]) {
      expect(syncEventSchema.safeParse(ev('feature_used', { feature: 'clinical_widget', specialty: 'ortho', ...extra })).success, JSON.stringify(extra)).toBe(false);
    }
  });

  it('rejects free text, bad enums, bad ranges and unknown types', () => {
    expect(syncEventSchema.safeParse(ev('case_created', { caseId: CASE, specialty: 'Free Text!', caseTypeIndex: 1 })).success).toBe(false);
    expect(syncEventSchema.safeParse(ev('case_created', { caseId: CASE, specialty: 'ortho', caseTypeIndex: 21 })).success).toBe(false);
    expect(syncEventSchema.safeParse(ev('case_status_changed', { caseId: CASE, status: 'weird' })).success).toBe(false);
    expect(syncEventSchema.safeParse(ev('case_exported', { caseId: CASE, specialty: 'endo', caseTypeIndex: 0, formats: [], slideCount: 1, photoCount: 1 })).success).toBe(false);
    expect(syncEventSchema.safeParse(ev('feature_used', { feature: 'anything' })).success).toBe(false);
    // The Drive export event carries the feature word and the specialty only: no file or patient name can ride along.
    expect(syncEventSchema.safeParse(ev('feature_used', { feature: 'drive_export_save', specialty: 'ortho', fileName: 'Ali_CaseCapture.pptx' })).success).toBe(false);
    expect(syncEventSchema.safeParse(ev('feature_used', { feature: 'drive_export_save', specialty: 'Ali Hassan' })).success).toBe(false);
    expect(syncEventSchema.safeParse(ev('patient_note', {})).success).toBe(false);
    expect(syncEventSchema.safeParse(ev('app_opened', {}, { at: 'yesterday' })).success).toBe(false);
  });
});

describe('syncRequestSchema', () => {
  it('requires a device id and caps the batch at 200 events', () => {
    expect(syncRequestSchema.safeParse({ deviceId: CASE, events: [] }).success).toBe(true);
    expect(syncRequestSchema.safeParse({ events: [] }).success).toBe(false);
    const many = Array.from({ length: 201 }, () => ev('app_opened', {}));
    expect(syncRequestSchema.safeParse({ deviceId: CASE, events: many }).success).toBe(false);
    expect(syncRequestSchema.safeParse({ deviceId: CASE, events: [], extra: 1 }).success).toBe(false);
  });
});

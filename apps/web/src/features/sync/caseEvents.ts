import type { FEATURES } from '@casecapture/shared';
import type { CaseRecord, CaseStatus, OutputFormat } from '@/domain/types';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { db } from '@/storage/db';
import { track } from './events';
import { ensureSyncId } from './syncId';

/**
 * Small helpers that turn "something happened to a case" into a queued usage event. They only ever pass ids, numbers
 * and fixed words to `track` — never any text the dentist typed. Every helper is fire-and-forget and never throws,
 * so tracking can never get in the way of saving or exporting a case.
 */

type Feature = (typeof FEATURES)[number];

async function caseTypeIndex(specialtyId: string, caseType: string): Promise<number> {
  // The dentist's own copy first (their case types may differ from the standard), then the built-in list.
  const types = (await db.templates.get(specialtyId))?.caseTypes ?? BUILT_IN_SPECIALTIES[specialtyId]?.caseTypes ?? [];
  return Math.min(20, Math.max(0, types.indexOf(caseType)));
}

async function safe(work: () => Promise<unknown>): Promise<void> {
  try {
    await work();
  } catch (e) {
    console.warn('Could not queue a usage event', e);
  }
}

export const trackCaseCreated = (c: CaseRecord): Promise<void> =>
  safe(async () => {
    await track('case_created', { caseId: await ensureSyncId(c), specialty: c.specialty, caseTypeIndex: await caseTypeIndex(c.specialty, c.casetype) });
  });

export const trackCaseDeleted = (c: Pick<CaseRecord, 'id' | 'syncId'>): Promise<void> =>
  safe(async () => {
    await track('case_deleted', { caseId: await ensureSyncId(c) });
  });

export const trackStatusChanged = (c: Pick<CaseRecord, 'id' | 'syncId'>, status: CaseStatus): Promise<void> =>
  safe(async () => {
    await track('case_status_changed', { caseId: await ensureSyncId(c), status });
  });

// Charging is no longer an event: a new case is authorised online through POST /v1/charges (see onlineCharge.ts).

export interface ExportInfo {
  formats: OutputFormat[];
  /** Physical slides in the generated deck (hidden slides excluded). */
  slideCount: number;
  /** Photos placed in the case (those left in "unused" excluded). */
  photoCount: number;
  /** The charge cycle this export belongs to (1 = first paid export). */
  cycle?: number;
}

export const trackCaseExported = (c: CaseRecord, info: ExportInfo): Promise<void> =>
  safe(async () => {
    await track('case_exported', {
      caseId: await ensureSyncId(c),
      specialty: c.specialty,
      caseTypeIndex: await caseTypeIndex(c.specialty, c.casetype),
      formats: [...new Set(info.formats)],
      slideCount: Math.min(500, Math.max(0, Math.round(info.slideCount))),
      photoCount: Math.min(1000, Math.max(0, Math.round(info.photoCount))),
      ...(info.cycle && info.cycle > 1 ? { cycle: Math.min(1000, info.cycle) } : {}),
    });
  });

export const trackFeature = (feature: Feature, specialty?: string): Promise<void> =>
  safe(async () => {
    await track('feature_used', specialty ? { feature, specialty } : { feature });
  });

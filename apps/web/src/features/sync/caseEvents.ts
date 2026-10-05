import type { FEATURES } from '@casecapture/shared';
import type { CaseRecord, CaseStatus, OutputFormat } from '@/domain/types';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { db, kvGet, kvSet } from '@/storage/db';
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

const WIDGETS_SEEN_KEY = 'tracked.clinicalWidgets';
const widgetsSeenNow = new Set<string>();

/**
 * A clinical widget was filled in for a case for the first time: ONE `clinical_widget` event per case per widget, however often
 * it is edited, cleared or refilled. The device remembers which (case, widget) pairs it has already counted; that memory never
 * leaves the device, and the event itself carries only the feature name and the specialty.
 */
export const trackClinicalWidget = (c: Pick<CaseRecord, 'id' | 'specialty'>, widgetId: string): Promise<void> =>
  safe(async () => {
    const key = `${c.id}|${widgetId}`;
    if (widgetsSeenNow.has(key)) return;
    widgetsSeenNow.add(key);
    const seen = await kvGet<string[]>(WIDGETS_SEEN_KEY, []);
    if (seen.includes(key)) return;
    await kvSet(WIDGETS_SEEN_KEY, [...seen, key].slice(-2000));
    await trackFeature('clinical_widget', c.specialty);
    // The planning tooth chart is also counted on its own: its first item in a case, once per case (the same gate as above).
    if (widgetId === 'teethPlan') await trackFeature('plan_chart', c.specialty);
  });

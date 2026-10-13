import type { FEATURES } from '@casecapture/shared';
import type { CaseRecord, CaseStatus, OutputFormat } from '@/domain/types';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { db, kvGet, kvSet } from '@/storage/db';
import { track } from './events';
import { ensureSyncId } from './syncId';
import { isSample, isSampleId } from '@/features/sample/flag';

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

/**
 * Like `safe`, for an event about one case: the made-up sample case is nobody's real case, so nothing about it is queued (no fingerprint of it ever leaves this device;
 * its own two events, `sample_case_open` and `sample_case_export`, carry no case id and go through `trackFeature`).
 */
async function safeCase(c: Pick<CaseRecord, 'id'> & { sample?: unknown }, work: () => Promise<unknown>): Promise<void> {
  if (isSample(c) || (await isSampleId(c.id))) return;
  await safe(work);
}

export const trackCaseCreated = (c: CaseRecord): Promise<void> =>
  safeCase(c, async () => {
    await track('case_created', { caseId: await ensureSyncId(c), specialty: c.specialty, caseTypeIndex: await caseTypeIndex(c.specialty, c.casetype) });
  });

export const trackCaseDeleted = (c: Pick<CaseRecord, 'id' | 'syncId'>): Promise<void> =>
  safeCase(c, async () => {
    await track('case_deleted', { caseId: await ensureSyncId(c) });
  });

export const trackStatusChanged = (c: Pick<CaseRecord, 'id' | 'syncId'>, status: CaseStatus): Promise<void> =>
  safeCase(c, async () => {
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
  safeCase(c, async () => {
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
  safeCase(c, async () => {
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

const JOURNEY_SEEN_KEY = 'tracked.journey';
const JOURNEY_FEATURE = {
  mark: 'journey_mark',
  photo: 'journey_step_photo',
  teeth: 'journey_step_teeth',
  rename: 'journey_stage_rename',
  owner: 'journey_owner',
  point_add: 'point_photo_add',
  point_pick: 'point_photo_pick',
  album_story: 'album_story_view',
} as const satisfies Record<string, Feature>;
const journeySeenNow = new Set<string>();

/**
 * Counted ONCE per case: the first time a step of its journey is marked, and the first time a stage owner is typed. The device remembers which
 * (case, kind) pairs it has counted (that memory never leaves the device, same gate as `trackClinicalWidget`); the event carries only the
 * feature name and the specialty id, never a step, an owner name or a note.
 */
const trackJourneyOnce = (c: Pick<CaseRecord, 'id' | 'specialty'>, kind: 'mark' | 'owner' | 'photo' | 'teeth' | 'rename' | 'point_add' | 'point_pick' | 'album_story'): Promise<void> =>
  safeCase(c, async () => {
    const key = `${c.id}|${kind}`;
    if (journeySeenNow.has(key)) return;
    journeySeenNow.add(key);
    const seen = await kvGet<string[]>(JOURNEY_SEEN_KEY, []);
    if (seen.includes(key)) return;
    await kvSet(JOURNEY_SEEN_KEY, [...seen, key].slice(-2000));
    await trackFeature(JOURNEY_FEATURE[kind], c.specialty);
  });

/** The first photo taken for a diagnosis finding in a case (once per case; the event carries the specialty id only, never a finding or a tooth). */
export const trackPointPhotoAdd = (c: Pick<CaseRecord, 'id' | 'specialty'>): Promise<void> => trackJourneyOnce(c, 'point_add');
/** The first case photo attached to a diagnosis finding in a case (once per case). */
export const trackPointPhotoPick = (c: Pick<CaseRecord, 'id' | 'specialty'>): Promise<void> => trackJourneyOnce(c, 'point_pick');
/** The Photos step shown "By case story" for the first time in a case (once per case). */
export const trackAlbumStoryView = (c: Pick<CaseRecord, 'id' | 'specialty'>): Promise<void> => trackJourneyOnce(c, 'album_story');

export const trackJourneyMark = (c: Pick<CaseRecord, 'id' | 'specialty'>): Promise<void> => trackJourneyOnce(c, 'mark');
/** The first photo put on a step of a case (once per case; the event carries the specialty id only). */
export const trackJourneyStepPhoto = (c: Pick<CaseRecord, 'id' | 'specialty'>): Promise<void> => trackJourneyOnce(c, 'photo');
/** The first time a step of a case is given teeth (once per case; the event carries the specialty id only, never a tooth number). */
export const trackJourneyStepTeeth = (c: Pick<CaseRecord, 'id' | 'specialty'>): Promise<void> => trackJourneyOnce(c, 'teeth');
/** A stage was given a name of the dentist's own (once per case; the event carries the specialty id only, never the name). */
export const trackJourneyStageRename = (c: Pick<CaseRecord, 'id' | 'specialty'>): Promise<void> => trackJourneyOnce(c, 'rename');
export const trackJourneyOwner = (c: Pick<CaseRecord, 'id' | 'specialty'>): Promise<void> => trackJourneyOnce(c, 'owner');
/** A colleague on CaseCapture was picked as a stage's specialist (every pick; the event carries only the specialty id, never a name). */
export const trackJourneySpecialistPick = (c: Pick<CaseRecord, 'specialty'>): Promise<void> => trackFeature('journey_specialist_pick', c.specialty);
/** The WhatsApp invite line for a typed specialist name was opened. */
export const trackJourneySpecialistInvite = (c: Pick<CaseRecord, 'specialty'>): Promise<void> => trackFeature('journey_specialist_invite', c.specialty);
/** A stage was added from another specialty: one event per added stage (the specialty id is the case's own). */
export const trackJourneyStageAdd = (c: Pick<CaseRecord, 'specialty'>): Promise<void> => trackFeature('journey_stage_add', c.specialty);
/** The dentist answered Yes to "Mark case completed?" at the end of the journey. */
export const trackJourneyCompleted = (c: Pick<CaseRecord, 'specialty'>): Promise<void> => trackFeature('journey_completed', c.specialty);

const TOOTH_OWN_KEY = 'tracked.toothOptionOwn';
let toothOwnNow = false;
/**
 * The first own tooth-chart option the dentist made, counted ONCE (the device remembers it did; the event carries the feature name only,
 * never the option's name).
 */
export const trackToothOptionOwn = (): Promise<void> =>
  safe(async () => {
    if (toothOwnNow) return;
    toothOwnNow = true;
    if (await kvGet<boolean>(TOOTH_OWN_KEY, false)) return;
    await kvSet(TOOTH_OWN_KEY, true);
    await trackFeature('tooth_option_own');
  });

const PHOTO_HEALTH_KEY = 'tracked.photoHealth';
const photoHealthNow = new Map<string, string>();
/**
 * Picture health, counted for the owner's Console: "pictures could not be opened on a device" / "pictures came back by themselves".
 * At most ONE event per kind per day (UTC) per device; the device remembers the day (that memory never leaves it) and the event carries
 * the feature name only: no count, no text, nothing about the patient or the case.
 */
export const trackPhotoHealth = (kind: 'photos_stuck' | 'photos_healed'): Promise<void> =>
  safe(async () => {
    const day = new Date().toISOString().slice(0, 10);
    if (photoHealthNow.get(kind) === day) return;
    photoHealthNow.set(kind, day);
    const seen = await kvGet<Record<string, string>>(PHOTO_HEALTH_KEY, {});
    if (seen[kind] === day) return;
    await kvSet(PHOTO_HEALTH_KEY, { ...seen, [kind]: day });
    await trackFeature(kind);
  });

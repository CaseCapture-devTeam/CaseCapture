import { z } from 'zod';
import type { NotificationDto } from './billing.js';
import type { AnnouncementDto } from './campaigns.js';

/**
 * The ONLY events the server accepts from devices. Privacy rule: no free text
 * anywhere. Strings are ids (UUID) or tightly constrained identifiers/enums, and
 * every object is strict, so any unknown key (e.g. `patientName`) is rejected.
 */

const uuid = z.uuid();
const specialty = z.string().regex(/^[a-z][a-z0-9_~-]{1,40}$/);
const caseTypeIndex = z.number().int().min(0).max(20);
const format = z.enum(['pptx', 'pdf', 'html']);
const caseStatus = z.enum(['draft', 'active', 'completed', 'archived']);

const empty = z.strictObject({});
const caseRef = z.strictObject({ caseId: uuid });

export const SYNC_EVENT_TYPES = [
  'app_opened',
  'case_created',
  'case_exported',
  'case_counted',
  'case_deleted',
  'case_status_changed',
  'feature_used',
] as const;
export type SyncEventType = (typeof SYNC_EVENT_TYPES)[number];

/**
 * Reuse guard (branch 7). A case is charged once per "cycle": cycle 1 is the first paid export; a later cycle starts when
 * the free re-export window ended ('window_expired') or the device saw that most photos were replaced ('photos_replaced').
 * Only these small numbers/enums leave the device - never photo fingerprints.
 */
export const CHARGE_REASONS = ['first', 'window_expired', 'photos_replaced'] as const;
export type ChargeReason = (typeof CHARGE_REASONS)[number];
const cycle = z.number().int().min(1).max(1000);
const chargeReason = z.enum(CHARGE_REASONS);

/** Cycle 1 may only say 'first' (or nothing); a later cycle must say why it started and cannot be 'first'. */
const cycleAndReasonAgree = (d: { cycle?: number; reason?: ChargeReason }) =>
  (d.cycle ?? 1) === 1 ? d.reason === undefined || d.reason === 'first' : d.reason !== undefined && d.reason !== 'first';

export const FEATURES = ['ocr', 'html_export', 'template', 'duplicate', 'backup', 'restore', 'learning_reset', 'drive_backup', 'photo_edit', 'before_after', 'clinical_widget', 'specialty_template', 'drive_export_save', 'share_link',
  // Added with the share-visit funnel / feature-adoption insights
  'share_link_open', 'share_link_copy', 'share_link_whatsapp', 'drive_connect', 'drive_mirror_join', 'drive_files_open', 'drive_export_formats',
  'rewards_open', 'rewards_gifts_open', 'recharge_tap', 'invite_open', 'patient_read', 'ceph_read', 'plan_chart', 'template_edit',
  'photo_drag_order', 'photo_drag_category', 'photo_panel', 'photo_cover_pick', 'made_with_off', 'how_it_works_whats_new', 'export_share_sheet',
  // Added with the treatment journey and the patient page (the last four belong to the patient page)
  'journey_mark', 'journey_stage_add', 'journey_owner', 'journey_completed', 'patient_page_create', 'patient_page_update', 'patient_page_stop', 'patient_page_send',
  // Added with the Specialist field of a journey stage (a colleague picked from the platform, or invited by WhatsApp)
  'journey_specialist_pick', 'journey_specialist_invite',
  // Added with the dentist's own templates (a template made from scratch, not a customised standard one)
  'template_own_create',
  // Added with photos linked to treatment steps (the first photo put on a step of a case)
  'journey_step_photo',
  // Added with the teeth of a journey step (the first time a step of a case is given teeth)
  'journey_step_teeth',
  // Added with the patient page credit (a page that cost a case / one of the dentist's free first pages)
  'patient_page_charged', 'patient_page_free',
  // Added with own stage names (a stage given a name of the dentist's own; once per case)
  'journey_stage_rename',
  // Added with the dentist's own tooth-chart options (the first own option an account made)
  'tooth_option_own',
  // Added with team cases (a case shared end-to-end encrypted with colleagues)
  'team_share', 'team_invite', 'team_join', 'team_comment', 'team_suggest', 'team_decide', 'team_photo', 'team_export', 'team_stop',
  // Added with picture health (this device could not open its stored pictures / they came back by themselves; once per device per day each)
  'photos_stuck', 'photos_healed',
  // Added with photos on diagnosis points (a photo taken for a finding, one picked from the case, and the album's "By case story" view; each once per case)
  'point_photo_add', 'point_photo_pick', 'album_story_view',
  // Added with the sample case (a newcomer opened the made-up case of a specialty / made its files). Neither carries a case, a patient or any text.
  'sample_case_open', 'sample_case_export',
  // Added with the public portfolio (the day it opens, a case added or taken off, the page published, the link copied)
  'portfolio_open_moment', 'portfolio_case_add', 'portfolio_case_remove', 'portfolio_publish', 'portfolio_link_copy',
  // Added with the case video (a video made on the device from a case / the file shared or saved). Neither carries a case, a patient or any text.
  'case_video_made', 'case_video_shared',
  // Added with the case video studio (the studio opened / the look chosen for a made video, one word per look / the CaseCapture line removed from a made video). None carries a case, a patient or any text.
  'case_video_studio_open', 'case_video_style_clean', 'case_video_style_bold', 'case_video_style_elegant', 'case_video_style_warm', 'case_video_clean',
  // Added with the Marketing tab of the Owner Console (the owner opened it; no case, no patient, no text)
  'marketing_tab_open',

  // Added with four more looks (big moving words / journey map / case inside a phone / documentary), one word per look like the first four. None carries a case, a patient or any text.
  'case_video_style_words', 'case_video_style_journey', 'case_video_style_phone', 'case_video_style_documentary',
  // Added with the social picture (a before / after picture made for a post or a story) and the card after a dentist's fifth case (shown once; a button tapped)
  'social_picture', 'fifth_export_card_shown', 'fifth_export_card_tap',
] as const;
export type Feature = (typeof FEATURES)[number];

export const caseStatusSchema = caseStatus;

const dataSchemas = {
  app_opened: empty,
  case_created: z.strictObject({ caseId: uuid, specialty, caseTypeIndex }),
  case_exported: z.strictObject({
    caseId: uuid,
    specialty,
    caseTypeIndex,
    formats: z.array(format).min(1).max(3),
    slideCount: z.number().int().min(0).max(500),
    photoCount: z.number().int().min(0).max(1000),
    /** The charge cycle this export belongs to (missing = 1). The server checks it against the free window. */
    cycle: cycle.optional(),
  }),
  /** A case was charged. Missing cycle/reason = cycle 1, 'first' (older apps). */
  case_counted: z
    .strictObject({ caseId: uuid, specialty, cycle: cycle.optional(), reason: chargeReason.optional() })
    .refine(cycleAndReasonAgree, { message: 'cycle_reason_mismatch', path: ['reason'] }),
  case_deleted: caseRef,
  case_status_changed: z.strictObject({ caseId: uuid, status: caseStatus }),
  feature_used: z.strictObject({ feature: z.enum(FEATURES), specialty: specialty.optional() }),
} as const;

/** Epoch milliseconds, bounded to a sane range (2000-01-01 .. 2100-01-01). */
const at = z.number().int().min(946_684_800_000).max(4_102_444_800_000);

function envelope<T extends SyncEventType>(type: T) {
  return z.strictObject({ id: uuid, type: z.literal(type), at, data: dataSchemas[type] });
}

export const syncEventSchema = z.discriminatedUnion('type', [
  envelope('app_opened'),
  envelope('case_created'),
  envelope('case_exported'),
  envelope('case_counted'),
  envelope('case_deleted'),
  envelope('case_status_changed'),
  envelope('feature_used'),
]);

export type SyncEvent = z.infer<typeof syncEventSchema>;
export type SyncEventOf<T extends SyncEventType> = Extract<SyncEvent, { type: T }>;

export const MAX_SYNC_EVENTS = 50;

export const syncRequestSchema = z.strictObject({
  deviceId: uuid,
  events: z.array(syncEventSchema).max(MAX_SYNC_EVENTS),
});
export type SyncRequest = z.infer<typeof syncRequestSchema>;

/** Response body of POST /v1/sync. */
export interface SyncResponse {
  accepted: string[];
  licence: string;
  notifications: NotificationDto[];
  /** Latest published content version (see content.ts). A device that holds an older one fetches GET /v1/content. */
  contentVersion?: number;
  /** In-app messages from the owner (banners, pop-ups, gifts). Optional: older apps ignore it. */
  announcements?: AnnouncementDto[];
}

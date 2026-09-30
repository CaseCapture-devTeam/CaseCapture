import { z } from 'zod';
import type { NotificationDto } from './billing.js';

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

export const FEATURES = ['ocr', 'html_export', 'template', 'duplicate', 'backup', 'restore', 'learning_reset'] as const;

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
  }),
  case_counted: z.strictObject({ caseId: uuid, specialty }),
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

export const MAX_SYNC_EVENTS = 200;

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
}

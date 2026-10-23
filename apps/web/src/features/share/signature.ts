import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { sha256Hex } from '@/features/patientPage/sha256';

/** What a case holds that is bookkeeping, not content: the times, the Drive memory, the charge memories, the page and team keys. A change to these alone does not change what a shared page shows. */
const NOT_CONTENT: ReadonlySet<string> = new Set([
  'updatedAt',
  'editedAt',
  'autoAt',
  'exportedAt',
  'sharedAt',
  'driveFolderId',
  'driveSyncedAt',
  'dirty',
  'countedAt',
  'charge',
  'syncId',
  'patientPage',
  'patientPageCharge',
  'shareAuto',
  'previewPhoto',
  'patientConsent',
  'team',
  'teamCharge',
  'videoCharge',
  'videoCleanCharge',
  'videoStudio',
  'chipLog',
  'trashAct',
  'revivedAt',
  'deletedAt',
]);

/** A text for any value with the keys of every object in order, so the same content always gives the same text. */
function stable(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
    .join(',')}}`;
}

/**
 * The fingerprint of "what the shared copy of this case would show": the case's content and the list of its pictures (id, category, cover, order, size), never the pictures' bytes. Two
 * calls give the same answer while nothing the page shows changed, whatever else was saved (a backup stamp, a charge memory, the patient page's own update).
 */
export function caseSignature(c: CaseRecord, photos: readonly Pick<PhotoRecord, 'id' | 'category' | 'cover' | 'order' | 'w' | 'h'>[]): string {
  const content: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(c)) if (!NOT_CONTENT.has(k)) content[k] = v;
  const list = [...photos].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id)).map((p) => [p.id, p.category, p.cover, p.order, p.w, p.h]);
  return sha256Hex(stable({ c: content, p: list }));
}

import Dexie, { type EntityTable } from 'dexie';
import type { CaseRecord, PhotoRecord, Snapshot } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';

/** One learned value for a field ("ortho|plan.appliance", "ortho|findings", …). */
export interface LearnedItem {
  /** `${field}::${value.toLowerCase()}` */
  id: string;
  field: string;
  value: string;
  count: number;
  lastUsed: number;
  /** User-added (not in the built-in presets). */
  custom: boolean;
  pinned: boolean;
  hidden: boolean;
}

/** How often two values were used in the same case (co-occurrence). */
export interface PairItem {
  id: string; // `${a}||${b}` with a < b (field-qualified values)
  a: string;
  b: string;
  count: number;
}

/** A photo the user re-categorised — used to correct the classifier next time. */
export interface PhotoCorrection {
  id?: number;
  specialty: string;
  features: number[];
  nameHint: string;
  from: string;
  to: string;
  at: number;
}

export interface KV {
  key: string;
  value: unknown;
}

export interface SyncJob {
  id?: number;
  kind: 'case' | 'photo' | 'export' | 'delete';
  caseId: string;
  ref?: string;
  attempts: number;
  nextAt: number;
  error?: string;
}

export interface CustomTemplate extends Specialty {
  baseId: string;
  updatedAt: number;
}

export class CaseCaptureDB extends Dexie {
  cases!: EntityTable<CaseRecord, 'id'>;
  photos!: EntityTable<PhotoRecord, 'id'>;
  snapshots!: EntityTable<Snapshot, 'id'>;
  learned!: EntityTable<LearnedItem, 'id'>;
  pairs!: EntityTable<PairItem, 'id'>;
  corrections!: EntityTable<PhotoCorrection, 'id'>;
  kv!: EntityTable<KV, 'key'>;
  syncQueue!: EntityTable<SyncJob, 'id'>;
  templates!: EntityTable<CustomTemplate, 'id'>;

  constructor(name = 'casecapture') {
    super(name);
    this.version(1).stores({
      cases: 'id, specialty, status, updatedAt, createdAt, deletedAt, *tags',
      photos: 'id, caseId, [caseId+order]',
      snapshots: 'id, caseId, at',
      learned: 'id, field, lastUsed',
      pairs: 'id, a, b',
      corrections: '++id, specialty',
      kv: 'key',
      syncQueue: '++id, caseId, nextAt',
      templates: 'id, baseId',
    });
  }
}

export const db = new CaseCaptureDB();

export async function kvGet<T>(key: string, fallback: T): Promise<T> {
  const row = await db.kv.get(key);
  return row ? (row.value as T) : fallback;
}
export async function kvSet(key: string, value: unknown) {
  await db.kv.put({ key, value });
}

import type { CaseRecord, PointPhotos } from '@/domain/types';
import { pointKeyOfChip } from '@/features/cases/pointPhotos';
import type { Specialty } from '@/features/specialties/catalog';
import { slotKey } from '@/features/templates/identity';
import { chipKey } from '@/lib/chipAlias';
import type { SharedPhoto } from '../store';

/**
 * The photos of the findings on the team page (read-only): a key finding or a problem chip is found by its WORDS (`c:<chipKey(words)>`), the way the shared copy's links name
 * them (see ../pointLinks.ts). Only pictures that are in the shared set count, each once, in the order the lead linked them. Pure.
 */

export interface FindingPhotoLookup {
  /** The pictures linked to the finding with these words (empty when none). */
  of: (text: string) => SharedPhoto[];
  /** Is any picture linked to any finding? */
  any: boolean;
}

export function findingPhotoLookup(pp: PointPhotos | undefined, photos: readonly SharedPhoto[]): FindingPhotoLookup {
  const byId = new Map(photos.map((p) => [p.id, p]));
  const memo = new Map<string, SharedPhoto[]>();
  const of = (text: string): SharedPhoto[] => {
    const key = pointKeyOfChip(text);
    let hit = memo.get(key);
    if (!hit) {
      const seen = new Set<string>();
      hit = [];
      for (const x of pp?.points[key] ?? []) {
        const p = byId.get(x.id);
        if (p && !seen.has(p.id)) {
          seen.add(p.id);
          hit.push(p);
        }
      }
      memo.set(key, hit);
    }
    return hit;
  };
  return { of, any: Object.keys(pp?.points ?? {}).length > 0 };
}

export interface FindingGroup {
  /** The finding's words. */
  text: string;
  photos: SharedPhoto[];
}

/** The findings that have pictures, in the order the Diagnose chapter lists them: the key findings, then the problem chips column by column. The same words are one entry. */
export function findingGroups(body: Pick<CaseRecord, 'findings' | 'problem'>, sp: Pick<Specialty, 'problem'>, lookup: FindingPhotoLookup): FindingGroup[] {
  if (!lookup.any) return [];
  const out: FindingGroup[] = [];
  const seen = new Set<string>();
  const add = (text: string) => {
    const k = chipKey(text);
    if (!text.trim() || seen.has(k)) return;
    seen.add(k);
    const photos = lookup.of(text);
    if (photos.length) out.push({ text, photos });
  };
  for (const f of body.findings) add(f.text);
  sp.problem.forEach((col, i) => {
    for (const tag of body.problem?.[slotKey(col, i)] ?? []) add(tag.text);
  });
  return out;
}

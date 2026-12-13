import { describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import type { CaseTeam, PhotoRecord } from '@/domain/types';
import { openJson } from '../crypto';
import { importTeamKey } from '../keys';
import { publishBody, type ImageTools, type PublishDeps } from './publish';

/** What the lead publishes to the team (the pictures and the shared copy) is made from `blob` and `thumb`: the device-only display copy of a thumbnail is never part of it. */

const KEY = 'A'.repeat(43);
const MARK = 'TINYMARKER';
const tinyBytes = new TextEncoder().encode(MARK).buffer as ArrayBuffer;

describe('publishing a team case', () => {
  it('never reads, uploads or names the display copy', async () => {
    const full = new Blob(['FULL-IMAGE'], { type: 'image/jpeg' });
    const thumb = new Blob(['THUMB-IMAGE'], { type: 'image/jpeg' });
    const photo: PhotoRecord = {
      id: 'p1', caseId: 'c1', name: 'a.jpg', category: 'extraoral', order: 0, cover: true, w: 1000, h: 800, blob: full, thumb, mime: 'image/jpeg', createdAt: 1, updatedAt: 1,
      tiny: tinyBytes, tinyType: 'image/jpeg', tinyOf: '11:image/jpeg:1000x800',
    };
    const seen = { shrink: [] as Blob[], thumb: [] as Blob[] };
    const images: ImageTools = {
      shrink: vi.fn(async (b: Blob) => {
        seen.shrink.push(b);
        return { blob: new Blob(['SHRUNK']), w: 10, h: 8 };
      }),
      thumbUrl: vi.fn(async (b: Blob) => {
        seen.thumb.push(b);
        return 'data:image/jpeg;base64,AAAA';
      }),
      tinyUrl: vi.fn(async () => ''),
    };
    const uploaded: Uint8Array[] = [];
    let putBody: Uint8Array | null = null;
    const api = {
      addBlob: vi.fn(async (_id: string, sealed: Uint8Array) => {
        uploaded.push(sealed);
        return { id: 'blob-1' };
      }),
      putBody: vi.fn(async (_id: string, sealed: Uint8Array) => {
        putBody = sealed;
        return { rev: 2 };
      }),
      deleteBlobs: vi.fn(async () => 0),
    };
    const c = { ...blankCase(getSpecialty('endo')), id: 'c1', updatedAt: 5 };
    const team = { id: 't'.repeat(16), key: KEY, showPatient: false, allowExport: true, sharedAt: 1, publishedAt: 0, hash: '' } as CaseTeam;
    const cryptoKey = await importTeamKey(KEY);
    const out = await publishBody({ api: api as unknown as PublishDeps['api'], now: () => 10_000_000, images, ensureFull: async () => undefined }, {
      c, sp: getSpecialty('endo'), team, cryptoKey, rev: 1, foldedSeq: 0, lastManifest: [], blobs: [], keep: new Set(), photos: [photo], teamCaseId: team.id,
    });

    // the pictures were made from the real image and the real thumbnail
    expect(seen.shrink).toEqual([full]);
    expect(seen.thumb).toEqual([thumb]);
    expect(out.uploaded).toBe(1);
    // nothing readable or sealed holds the copy
    expect(JSON.stringify(out.body)).not.toMatch(/tiny/i);
    expect(JSON.stringify(out.body)).not.toContain(btoa(MARK));
    const opened = JSON.stringify(await openJson(putBody!, cryptoKey));
    expect(opened).not.toMatch(/tiny/i);
    expect(opened).not.toContain(btoa(MARK));
    expect(uploaded).toHaveLength(1);
  });
});

// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { ASSUMPTIONS, SELF_CHECK_FOLDER, runDriveSelfCheck, selfCheckText, type AssumptionId } from './selfCheck';
import { HttpDrive, seedOldDrive } from './driveHttpFake';

/** The real-Drive self-check, run against the request-level fake in both behaviours for a create inside a folder in the bin. */

let drive: HttpDrive;
const run = (over: Partial<Parameters<typeof runDriveSelfCheck>[0]> = {}) =>
  runDriveSelfCheck({ getToken: async () => 'tok', fetch: drive.fetch as typeof fetch, sleep: async () => undefined, appVersion: '9.9.9', now: () => new Date('2026-10-05T10:00:00Z'), ...over });

for (const mode of ['accept', 'notfound'] as const) {
  describe(`self-check (a create inside a binned folder ${mode === 'accept' ? 'succeeds' : 'is refused'})`, () => {
    beforeEach(() => {
      drive = new HttpDrive();
      drive.createUnderTrashed = mode;
    });

    it('names every expectation the provider relies on, answers each, and leaves nothing behind', async () => {
      const r = await run();
      expect(r.stopped).toBeNull();
      expect(r.lines.map((l) => l.id).sort()).toEqual(Object.keys(ASSUMPTIONS).sort());
      for (const l of r.lines) expect(l.what).toBe(ASSUMPTIONS[l.id as AssumptionId]);
      expect(r.lines.find((l) => l.id === 'createUnderTrashed')!.detail).toContain(mode === 'accept' ? 'succeeded' : 'refused');
      for (const id of ['trashedDescendants', 'moveWithUpload', 'nameQuery', 'propsMerge', 'orderByCreated', 'searchDelay'] as const) expect(r.lines.find((l) => l.id === id)!.ok, id).toBe(true);
      // The temporary folder and everything the check made are gone for good.
      expect(r.cleanedUp).toBe(true);
      expect(r.leftover).toBeNull();
      expect(drive.items.size).toBe(0);
    });

    it('works only inside its own temporary folder: it never reads, lists or touches anything else, however much else the Drive holds', async () => {
      const old = seedOldDrive(drive, [{ id: 'c1', patient: 'Ali', photos: 2, exports: ['pdf'] }]);
      const hand = drive.addHand({ name: 'Consent form.pdf', parents: [old.byCase.c1!.dir.id] });
      const before = new Map([...drive.items.values()].map((i) => [i.id, JSON.stringify([i.name, i.parents, i.appProperties, i.trashed, i.content.toString()])]));
      const r = await run();
      expect(r.cleanedUp).toBe(true);
      // Every seeded item is exactly as it was.
      for (const [id, snapshot] of before) {
        const i = drive.items.get(id)!;
        expect(JSON.stringify([i.name, i.parents, i.appProperties, i.trashed, i.content.toString()]), id).toBe(snapshot);
      }
      expect(drive.items.size).toBe(before.size);
      // No request names anything of the dentist's: no id of the seeded items, and no search for the app's own tags.
      for (const call of drive.log) {
        for (const id of before.keys()) expect(new RegExp(`/${id}([?&]|$)|${id}%27|'${id}'`).test(call.url), `${call.method} ${call.url}`).toBe(false);
        expect(decodeURIComponent(call.url)).not.toMatch(/value='(root|case|casedir|photo|thumb|library)'/);
      }
      expect(hand.trashed).toBe(false);
    });

    it('measures a slow search index (how long until a new folder can be found)', async () => {
      drive.searchLag = 6;
      const r = await run();
      const line = r.lines.find((l) => l.id === 'searchDelay')!;
      expect(line.ok).toBe(true);
      expect(line.detail).toMatch(/search by tag sees it/);
    });

    it('a Drive that does not merge tags or reports a different parent list is reported as different, not as a crash', async () => {
      const real = drive.fetch;
      drive.fetch = async (u, i) => {
        // A Drive that REPLACES appProperties on update.
        if ((i?.method ?? 'GET') === 'PATCH' && !String(u).includes('/upload/') && !String(u).includes('addParents')) {
          const body = JSON.parse(String(i!.body)) as { appProperties?: Record<string, string> };
          if (body.appProperties) {
            const id = /files\/([^?]+)/.exec(String(u))![1]!;
            const item = drive.items.get(id);
            if (item) item.appProperties = {};
          }
        }
        return real(u, i);
      };
      const r = await run();
      expect(r.lines.find((l) => l.id === 'propsMerge')!.ok).toBe(false);
      expect(r.cleanedUp).toBe(true);
    });

    it('stops with a plain reason when Google refuses (and has nothing to clean); a clean-up that fails says where the folder is', async () => {
      drive.failures.push({ when: (c) => c.method === 'POST', make: () => new Response('{}', { status: 401 }), times: 99 });
      const stopped = await run();
      expect(stopped.stopped).toContain('AuthExpired');
      expect(stopped.cleanedUp).toBe(true);
      expect(drive.items.size).toBe(0);

      drive = new HttpDrive();
      drive.createUnderTrashed = mode;
      drive.failures.push({ when: (c) => c.method === 'DELETE', make: () => new Response('{}', { status: 500 }), times: 99 });
      const left = await run();
      expect(left.cleanedUp).toBe(false);
      expect(left.leftover).toMatch(/^https:\/\/drive\.google\.com\/drive\/folders\/id\d+$/);
      expect([...drive.items.values()].some((i) => i.name === SELF_CHECK_FOLDER)).toBe(true);
    });

    it('the copyable report is plain text with the app version, every line and the clean-up result', async () => {
      const r = await run();
      const text = selfCheckText(r);
      expect(text).toContain('App version: 9.9.9');
      expect(text).toContain('2026-10-05T10:00:00.000Z');
      for (const id of Object.keys(ASSUMPTIONS)) expect(text).toContain(id);
      expect(text).toContain('The temporary folder was deleted.');
      expect(text).not.toMatch(/Bearer|tok\b/);
    });
  });
}

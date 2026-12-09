import { describe, expect, it } from 'vitest';
import { makeInsights } from '@casecapture/shared/insightsFixture';
import { sql } from 'drizzle-orm';
import { createTestContext } from '../test/helpers.js';
import { makeUser } from '../test/adminHelpers.js';
import { body, postIssues, report } from '../test/issuesHelpers.js';
import { buildDigest, renderDigest } from './insightsDigest.js';
import { weeklyIssueLine } from './issues.js';

const NOW = Date.UTC(2026, 9, 4, 5, 0, 0);

describe('the weekly e-mail\'s issue line', () => {
  it('says how many new problem groups there were and which reached the most dentists, in English and Arabic, in the text and the html', () => {
    const issues = { newGroups: 3, top: [{ signature: 'sync.slow.send', kind: 'sync_slow' as const, dentists: 4 }, { signature: 'video.recorder_failed:EncodingError', kind: 'video_failed' as const, dentists: 2 }] };
    const d = renderDigest(makeInsights(), NOW, 'https://app.example', issues);
    for (const text of [d.text, d.html]) {
      expect(text).toContain('3 new problem group(s) this week.');
      expect(text).toContain('sync.slow.send (4), video.recorder_failed:EncodingError (2)');
      expect(text).toContain('3 مجموعة مشكلات جديدة هذا الأسبوع.');
    }
  });

  it('says the calm line when there are none, and nothing at all when the issue numbers are not available', () => {
    expect(renderDigest(makeInsights(), NOW, 'https://app.example', { newGroups: 0, top: [] }).text).toContain('No new problem groups this week.');
    const without = renderDigest(makeInsights(), NOW, 'https://app.example', null).text;
    expect(without).not.toContain('problem group');
  });

  it('is read from the database: new groups of the week, the three with the most dentists, fixed groups left out', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const a = await makeUser(ctx);
    const b = await makeUser(ctx);
    await postIssues(ctx, a.token, body({ reports: [report({ signature: 'sync.slow.send' })] }));
    await postIssues(ctx, b.token, body({ reports: [report({ signature: 'sync.slow.send' })] }));
    await postIssues(ctx, a.token, body({ reports: [report({ kind: 'app_error', signature: 'app.error:TypeError:zzz111' })] }));
    await postIssues(ctx, a.token, body({ reports: [report({ kind: 'video_failed', signature: 'video.failed' })] }));
    await ctx.db.run(sql`update issues set status = 'fixed' where signature = 'video.failed'`);
    const line = await weeklyIssueLine(ctx.db, ctx.now());
    expect(line.newGroups).toBe(3);
    expect(line.top.map((t) => [t.signature, t.dentists])).toEqual([['sync.slow.send', 2], ['app.error:TypeError:zzz111', 1]]);
    expect((await buildDigest(ctx.db, ctx.now(), 'https://app.example')).text).toContain('sync.slow.send (2)');
    await ctx.close();
  });
});

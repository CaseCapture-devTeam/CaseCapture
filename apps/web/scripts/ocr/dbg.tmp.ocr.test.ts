import { it } from 'vitest';
import { runCephPipeline } from './currentReaders';
import { listFixtures } from './harness';
it('dbg', async () => {
  const ids = (process.env.IDS ?? '').split(',');
  for (const f of listFixtures().filter((x) => ids.includes(x.id))) {
    const run = await runCephPipeline(f.path);
    console.log('### ' + f.id + ' ' + JSON.stringify(run.result.stats));
    for (const r of run.result.readings) console.log(r.key.padEnd(13), String(r.value).padStart(7), r.verified.padEnd(10), r.labelMatch, r.confidence, r.flags.join(','), r.alternatives ?? '', '|', r.source);
  }
});

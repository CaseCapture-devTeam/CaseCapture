import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';

/**
 * The film of the whole story, made for real (docs/round-30-preview/). Not part of the normal run: switch it on with
 *   STORY_PICTURES=1 npx playwright test -c e2e/story-preview.config.ts
 * It opens the app's development server in Microsoft Edge (it has the H.264 and AAC encoders), makes the app's drawn SAMPLE cosmetic case on this device (no patient: every picture is
 * drawn), gives its veneer teeth pictures before, during and after and a finished step each, and then makes the film through the app's own code (`makeVideoOfCase`, the same
 * path as the studio's button). The finished MP4 is saved, and frames of it are cut out with ffmpeg (`FFMPEG`, or the one on the path) into strips of pictures.
 */
const on = process.env.STORY_PICTURES === '1';
const OUT = new URL('../../../docs/round-30-preview/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const FFMPEG = process.env.FFMPEG ?? 'ffmpeg';

interface Scene {
  id: string;
  kind: string;
  start: number;
  end: number;
}

const code = (o: { format: string; lang: string; style: string }) => `(async () => { try {
  const dbm = await import('/src/storage/db.ts');
  await dbm.openUserDb('preview-user');
  const i18n = (await import('/src/i18n/index.ts')).default;
  await i18n.changeLanguage('${o.lang}');
  const { createSample } = await import('/src/features/sample/install.ts');
  const { db } = dbm;
  const { getSpecialty } = await import('/src/app/stores.ts');
  const id = await createSample('cosmetic', '${o.lang}');
  let c = await db.cases.get(id);
  const sp = getSpecialty(c.specialty);
  const { drawing } = await import('/src/features/sample/art/index.ts');
  const { rasterize } = await import('/src/features/sample/art/render.ts');
  const { artInputOfRecipe } = await import('/src/features/sample/artInput.ts');
  const { loadRecipe } = await import('/src/features/sample/recipes/index.ts');
  const { addPhotos } = await import('/src/features/photos/service.ts');
  const { photoCategoriesFor } = await import('/src/features/specialties/catalog.ts');
  const { deriveJourney, putMark, addStepPhoto, writeJourney } = await import('/src/features/cases/journey.ts');
  const { addPointPhoto, writePointPhotos } = await import('/src/features/cases/pointPhotos.ts');
  const { saveCase } = await import('/src/features/cases/repo.ts');
  const recipe = await loadRecipe('cosmetic');
  const cats = photoCategoriesFor(sp);

  // more drawn pictures: for each veneer tooth an X-ray (found), one taken during the treatment and one after
  const teeth = ['13', '12', '11', '21', '22', '23'];
  const made = {};
  const draw = async (kind, phase, tooth, cat, name) => {
    const blob = await rasterize(drawing(kind, phase, artInputOfRecipe(recipe, { tooth }), '${o.lang}'), { type: 'image/jpeg', quality: 0.9 });
    const [rec] = await addPhotos(c.id, c.specialty, cats, [new File([blob], name, { type: 'image/jpeg' })], undefined, { category: cat });
    return rec.id;
  };
  for (const t of teeth) {
    made[t] = {
      found: await draw('periapical', 'before', t, 'intraoral', 'Tooth ' + t + ' X-ray.jpg'),
      during: await draw('retracted', 'during', t, 'during', 'Tooth ' + t + ' preparation.jpg'),
      after: await draw('periapical', 'after', t, 'final', 'Tooth ' + t + ' after.jpg'),
    };
  }
  c = await db.cases.get(id);
  // the veneer steps are done, one every few days, each with its pictures; one X-ray is also linked to the finding it shows
  let j = c.journey;
  const now = Date.now();
  let n = 0;
  for (const stage of deriveJourney(c, sp).stages) {
    for (const x of stage.steps) {
      const t = x.teeth.length === 1 ? x.teeth[0] : null;
      if (!t || !made[t]) continue;
      j = putMark(j, stage.id + '|' + x.key, { s: 'done', at: now - (30 - n * 3) * 86400000 }, now);
      j = addStepPhoto(j, stage.id, x.text, made[t].found, 'before');
      j = addStepPhoto(j, stage.id, x.text, made[t].during, 'during');
      j = addStepPhoto(j, stage.id, x.text, made[t].after, 'after');
      n++;
    }
  }
  const d = structuredClone(c);
  writeJourney(d, j);
  writePointPhotos(d, addPointPhoto(d.pointPhotos, 'i:teeth|discoloured.stain', made['11'].found, '11'));
  await saveCase(d);
  c = await db.cases.get(id);
  const photos = await db.photos.where('caseId').equals(id).toArray();

  const make = await import('/src/features/caseVideo/make.ts');
  const choices = { format: '${o.format}', length: 'story', style: '${o.style}', brandLine: true };
  const kit = await make.loadStoryKit({ c, sp, photos, lang: '${o.lang}' });
  const { board } = make.boardOf(kit, await make.loadFilmPieces(), choices);
  const scenes = board.scenes.filter((s) => s.on).map((s) => ({ id: s.id, kind: s.kind, start: s.start, end: s.end }));
  const made2 = await make.makeVideoOfCase({ c, sp, photos, format: choices.format, lang: '${o.lang}', audio: new AudioContext(), style: choices.style, length: 'story', mood: 'calm', brandLine: true });
  const buf = new Uint8Array(await made2.blob.arrayBuffer());
  const STEP = 3 * 1024 * 1024;
  for (let i = 0; i < buf.length; i += STEP) {
    let s = '';
    const part = buf.subarray(i, Math.min(buf.length, i + STEP));
    for (let k = 0; k < part.length; k += 0x8000) s += String.fromCharCode.apply(null, part.subarray(k, k + 0x8000));
    await __chunk(btoa(s));
  }
  const { blob, ...rest } = made2;
  return { scenes, rest, chapters: kit.input.teeth.map((t) => t.label + ' (' + t.photos.length + ' pictures)'), photos: board.photoIds.length, duration: board.duration };
} catch (e) { return { error: String((e && e.stack) || e) }; } })()`;

function frames(mp4: string, times: number[], dir: string, strip: string, width: number): void {
  const files = times.map((t, i) => {
    const f = join(dir, `f${i}.png`);
    const r = spawnSync(FFMPEG, ['-y', '-loglevel', 'error', '-ss', String(Math.max(0, t)), '-i', mp4, '-frames:v', '1', '-vf', `scale=${width}:-1`, f]);
    expect(r.status, `ffmpeg: ${r.stderr}`).toBe(0);
    return f;
  });
  const r = spawnSync(FFMPEG, ['-y', '-loglevel', 'error', ...files.flatMap((f) => ['-i', f]), '-filter_complex', `hstack=inputs=${files.length}`, strip]);
  expect(r.status, `ffmpeg: ${r.stderr}`).toBe(0);
}

const runs = [
  { name: 'tall-en', format: 'story', lang: 'en', style: 'clean', keepFilm: true },
  { name: 'square-ar', format: 'square', lang: 'ar', style: 'warm', keepFilm: false },
] as const;

for (const run of runs) {
  test(`the whole story, ${run.name}`, async ({ page, context }) => {
    test.skip(!on, 'only when STORY_PICTURES=1');
    mkdirSync(OUT, { recursive: true });
    await context.route('**/v1/**', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{}' }));
    const chunks: Buffer[] = [];
    await page.exposeFunction('__chunk', (b64: string) => void chunks.push(Buffer.from(b64, 'base64')));
    await page.goto('/login', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2500);
    const res = (await page.evaluate(code(run))) as { error?: string; scenes: Scene[]; rest: Record<string, unknown>; chapters: string[]; photos: number; duration: number };
    expect(res.error, res.error).toBeUndefined();
    const tmp = mkdtempSync(join(tmpdir(), 'story-'));
    const mp4 = run.keepFilm ? join(OUT, 'whole-story-sample.mp4') : join(tmp, 'film.mp4');
    writeFileSync(mp4, Buffer.concat(chunks));
    const info = { ...res.rest, chapters: res.chapters, pictures: res.photos, megabytes: Math.round((statSync(mp4).size / 1048576) * 10) / 10 };
    writeFileSync(join(OUT, `whole-story-${run.name}.json`), JSON.stringify(info, null, 1));
    // the film is complete: every frame drawn, encoded and in the file, and under the size budget
    expect(res.rest.framesDelivered).toBe(res.rest.framesExpected);
    expect(info.megabytes).toBeLessThan(58);

    const teeth = res.scenes.filter((s) => s.kind === 'tooth');
    const pages = res.scenes.filter((s) => s.kind === 'toothPhotos');
    const one = teeth[Math.min(2, teeth.length - 1)]!;
    const page1 = pages.find((s) => s.id.startsWith(`${one.id}-p`))!;
    const chapter = [one.start + 0.3, one.start + 1.4, one.start + 2.8, one.end - 0.2, page1.end - 0.3];
    const find = (kind: string) => res.scenes.find((s) => s.kind === kind)!;
    const film = [teeth[0]!.end - 0.3, find('findings').end - 0.5, teeth[teeth.length - 1]!.start + 4, find('after').end - 0.4, find('wipe').start + 2.5];
    const width = run.format === 'story' ? 540 : 640;
    try {
      frames(mp4, chapter, tmp, join(OUT, `whole-story-${run.name}-chapter.png`), width);
      frames(mp4, film, tmp, join(OUT, `whole-story-${run.name}-film.png`), width);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
}

import { test, expect, createAccount, login, watchErrors } from './support/app';
import { buildFullCase, goStep } from './support/flows';
import { NO_BLOBS } from './support/skips';
import { mp4Tracks } from './support/mp4';

test('J10 case video: open the studio, choose a style, make a short video, save it', async ({ page, request, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOBS);
  test.setTimeout(300_000);
  const watch = watchErrors(page);
  await login(page, await createAccount(request));
  const c = await buildFullCase(page, { tick: true, hero: true });
  await goStep(page, c.url, 'export');

  // the studio opens from the Export page, with a live preview and the four styles
  await page.getByRole('button', { name: /^Video/ }).click();
  const studio = page.getByRole('dialog');
  await expect(studio.getByText('Case video studio').first()).toBeVisible();
  await expect(studio.getByText(/0:\d\d \/ 0:\d\d/)).toBeVisible({ timeout: 30_000 });
  await studio.getByText('Elegant dark', { exact: true }).click();
  await studio.getByText('Calm', { exact: true }).click();
  await studio.getByRole('radio', { name: /Short|Full story/ }).first().click().catch(() => undefined);

  // make it: honest progress, then a file
  await studio.getByRole('button', { name: 'Make the video' }).click();
  // a face picture is in the film: the patient-agreed question comes first (a second dialog on top of the studio)
  const agree = page.getByRole('button', { name: 'My patient agreed' });
  await agree.waitFor({ timeout: 6000 }).then(() => agree.click()).catch(() => undefined);
  const save = studio.getByRole('button', { name: /^(Save|Download|Share)/ }).first();
  await expect(save).toBeVisible({ timeout: 240_000 });
  await page.screenshot({ path: 'beta-shots/j10-done.png' });
  // the finished film plays in the dialog: read it back from the player (saving goes through the device's own save dialog, which a test cannot press)
  const b64 = await studio.locator('video').evaluate(async (v: HTMLVideoElement) => {
    const buf = new Uint8Array(await (await (await fetch(v.currentSrc)).blob()).arrayBuffer());
    let s = '';
    for (let i = 0; i < buf.length; i += 8192) s += String.fromCharCode(...buf.subarray(i, i + 8192));
    return btoa(s);
  });
  // the picture runs at least as long as the sound: nothing after the last picture (the file ended on a black frame when the sound ran 17 ms longer)
  const tracks = mp4Tracks(Buffer.from(b64, 'base64'));
  expect(tracks.video, 'the file has a picture track').not.toBeNull();
  if (tracks.audio !== null) expect(tracks.video!).toBeGreaterThanOrEqual(tracks.audio);
  const film = await studio.locator('video').evaluate(async (v: HTMLVideoElement) => {
    await new Promise<void>((ok) => (v.readyState >= 1 ? ok() : v.addEventListener('loadedmetadata', () => ok(), { once: true })));
    const canvas = document.createElement('canvas');
    canvas.width = 90;
    canvas.height = 160;
    const ctx = canvas.getContext('2d')!;
    const lum = async (t: number) => {
      await new Promise<void>((ok) => {
        v.addEventListener('seeked', () => ok(), { once: true });
        v.currentTime = t;
      });
      ctx.drawImage(v, 0, 0, 90, 160);
      const d = ctx.getImageData(0, 0, 90, 160).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += d[i]! + d[i + 1]! + d[i + 2]!;
      return Math.round(sum / (d.length / 4) / 3);
    };
    const dur = v.duration;
    const marks = [dur / 2, dur - 1.5, dur - 0.5, dur - 0.1, dur - 0.034];
    const lums: number[] = [];
    for (const t of marks) lums.push(await lum(t));
    return { dur, lums };
  });
  const bytes = Buffer.from(b64, 'base64');
  expect(bytes.length).toBeGreaterThan(50_000);
  expect(film.dur).toBeGreaterThan(10);
  expect(bytes.subarray(4, 8).toString('latin1') === 'ftyp' || bytes[0] === 0x1a, 'a real video file').toBe(true);
  // the film must not end on a black frame: the closing card is held to the last frame
  const last = film.lums[film.lums.length - 1]!;
  expect(last, `last frame brightness ${last} (frames before: ${film.lums.join(', ')})`).toBeGreaterThan(12);
  watch.expectClean();
});

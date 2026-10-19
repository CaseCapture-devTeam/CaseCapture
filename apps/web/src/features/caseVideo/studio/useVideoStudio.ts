import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Feature } from '@casecapture/shared';
import { useEditor } from '@/app/stores';
import { beginBusy } from '@/app/busy';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { useSession } from '@/features/auth/session';
import { ensureFullPhotos } from '@/features/drive/fullPhotos';
import { unreadableOf } from '@/features/photos/health/probe';
import { requestHealthCheck } from '@/features/photos/health/signal';
import { detectPlatform, isDelivered, runAction, type DeliverFile, type DeliverResult } from '@/features/export/deliver';
import { videoReadiness } from '@/features/export/video/readiness';
import type { Storyboard } from '@/features/export/video/types';
import type { OutlineScene } from '@/features/export/video/storyboard';
import { isSample } from '@/features/sample/flag';
import { reportVideoFailed } from '@/features/issues/reporting';
import { ensureVideoCharged, ensureVideoCleanCharged } from '@/features/sync/onlineCharge';
import { trackFeature } from '@/features/sync/caseEvents';
import { commitVideoCharge, commitVideoCleanCharge, commitVideoStudio } from '../commit';
import { planCleanCost, planVideoCost, videoTakesCase, type CleanCostPlan, type VideoCostPlan } from '../cost';
import { boardOf, loadFilmPieces, loadStoryKit, type FilmPieces, type StoryKit } from '../make';
import { STUDIO_LENGTHS } from '../model';
import type { VideoHelloRow } from '@/storage/db';
import { helloSeconds } from '@/features/export/video/hello';
import { dropHello, keepHello, loadHello, clipOfRow } from '../hello/store';
import { choicesOf, sameChoices, studioOf, type StudioChoices } from './choices';

/**
 * The state of the case video STUDIO for one case: the dentist's choices (kept on the case, so reopening shows the same studio on every device), the film those choices
 * make (the storyboard, its list of lines, how long it runs), what it will cost, and the steps of making it (a consent reminder for faces, the charge for the video, the
 * charge for removing the CaseCapture line, the pictures, the film, the finished file). The engine is loaded with `import()` only when the studio is opened.
 */

export type VideoProblem =
  | { code: 'offline' }
  | { code: 'charge_error' }
  | { code: 'blocked'; reason: 'trial_exhausted' | 'limit_reached' }
  | { code: 'clean_blocked' }
  | { code: 'clean_offline' }
  | { code: 'clean_error' }
  | { code: 'unsupported' }
  | { code: 'pictures_unreadable' }
  | { code: 'picture_failed'; counted: boolean; detail?: string }
  | { code: 'failed'; counted: boolean; detail?: string };

/** The browser's own words for what went wrong, as one short line (a browser error string; it never holds patient data). */
export function errorDetail(e: unknown): string {
  const x = (e ?? {}) as { name?: unknown; message?: unknown; code?: unknown };
  const msg = typeof x.message === 'string' ? x.message : '';
  const name = typeof x.name === 'string' && x.name !== 'Error' && x.name !== 'VideoError' && !msg.startsWith(x.name) ? x.name : '';
  const base = [name, msg].filter(Boolean).join(': ') || (typeof x.code === 'string' ? x.code : '') || String(e ?? 'unknown');
  return base.replace(/\s+/g, ' ').trim().slice(0, 300);
}

export type VideoState =
  | { kind: 'idle' }
  /** A face photo may be in the film: the consent reminder is open. */
  | { kind: 'consent' }
  | { kind: 'working'; phase: 'checking' | 'prepare' | 'record' | 'finish'; fraction: number; secondsLeft: number | null; paused: boolean }
  | { kind: 'done'; url: string; file: DeliverFile; seconds: number; format: StudioChoices['format']; container: 'mp4' | 'webm'; music: boolean; way: 'webcodecs' | 'recorder'; bitrate: number }
  | { kind: 'problem'; problem: VideoProblem }
  | { kind: 'cancelled' };

export type StoryState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; kit: StoryKit; pieces: FilmPieces };

export interface DeliverLine {
  how: DeliverResult['how'];
  hint?: string;
}

/** A neutral file name: the specialty and the day, never the patient. */
export function videoFileName(c: Pick<CaseRecord, 'specialty' | 'sample'>, container: 'mp4' | 'webm', now = new Date()): string {
  const day = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  return isSample(c) ? `CaseCapture_sample_case_video.${container}` : `CaseCapture_case_video_${c.specialty.replace(/[^a-z0-9_-]/gi, '')}_${day}.${container}`;
}

const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;

/** An audio context made inside the dentist's tap (a phone only lets sound start from a tap). Null where the browser has none. */
function newAudio(): AudioContext | null {
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    const ac = new Ctor();
    void ac.resume().catch(() => undefined);
    return ac;
  } catch {
    return null;
  }
}

/** How long the choices are kept still before they are saved on the case. */
export const SAVE_AFTER_MS = 600;

export function useVideoStudio(c: CaseRecord, sp: Specialty, photos: readonly PhotoRecord[]) {
  const { i18n } = useTranslation();
  const lang: 'en' | 'ar' = i18n.language === 'ar' ? 'ar' : 'en';
  const claims = useSession((s) => s.licence);
  const [state, setState] = useState<VideoState>({ kind: 'idle' });
  const [choices, setChoices] = useState<StudioChoices>(() => choicesOf(c.videoStudio));
  const [story, setStory] = useState<StoryState>({ status: 'loading' });
  /** The "tooth by tooth" length was chosen for the dentist (the case has teeth with pictures and he never chose a length): the studio says so, once. */
  const [suggested, setSuggested] = useState(false);
  const suggestedOnce = useRef(false);
  const [nonce, setNonce] = useState(0);
  const [online, setOnline] = useState(isOnline());
  const [line, setLine] = useState<DeliverLine | null>(null);
  // the dentist's own hello for this case: kept on this device only (see `../hello/store.ts`)
  const [hello, setHello] = useState<VideoHelloRow | null>(null);
  const abort = useRef<AbortController | null>(null);
  const alive = useRef(true);
  const urlRef = useRef<string | null>(null);
  /** After a failure the next try uses the other way (the browser's recorder), once; reset when a video is made. Kept per case. */
  const retryWay = useRef<{ caseId: string; path: 'recorder' | undefined; detail: string }>({ caseId: '', path: undefined, detail: '' });
  const caseRef = useRef(c);
  caseRef.current = c;

  // ---------------------------------------------------------------- the choices stay on the case
  const saved = useRef<StudioChoices>(choices);
  const pending = useRef<StudioChoices | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const p = pending.current;
    pending.current = null;
    if (!p) return;
    saved.current = p;
    void commitVideoStudio(caseRef.current.id, studioOf(p, Date.now())).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (sameChoices(choices, saved.current)) {
      pending.current = null;
      return;
    }
    pending.current = choices;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, SAVE_AFTER_MS);
  }, [choices, flush]);

  useEffect(() => {
    alive.current = true;
    const on = () => setOnline(isOnline());
    window.addEventListener('online', on);
    window.addEventListener('offline', on);
    return () => {
      alive.current = false;
      window.removeEventListener('online', on);
      window.removeEventListener('offline', on);
      abort.current?.abort();
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      flush();
    };
  }, [flush]);

  useEffect(() => {
    let dead = false;
    void loadHello(c.id).then((row) => {
      if (!dead) setHello(row);
    });
    return () => {
      dead = true;
    };
  }, [c.id]);
  const keepHelloClip = useCallback(async (row: VideoHelloRow): Promise<boolean> => {
    const ok = await keepHello(row);
    if (ok && alive.current) setHello(row);
    return ok;
  }, []);
  const removeHelloClip = useCallback(() => {
    setHello(null);
    void dropHello(caseRef.current.id);
  }, []);

  const ready = useMemo(() => videoReadiness(c, sp, photos), [c, sp, photos]);
  const photoSig = photos.map((p) => `${p.id}:${p.category}`).join('|');

  // ---------------------------------------------------------------- the case read into the film (once per case and language)
  useEffect(() => {
    if (ready.missing) return;
    let dead = false;
    setStory({ status: 'loading' });
    Promise.all([loadStoryKit({ c: caseRef.current, sp, photos, lang }), loadFilmPieces()])
      .then(([kit, pieces]) => {
        if (!dead) setStory({ status: 'ready', kit, pieces });
      })
      .catch(() => {
        if (!dead) setStory({ status: 'error' });
      });
    return () => {
      dead = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.id, lang, photoSig, ready.missing, sp, nonce]);

  // the first time the studio reads a case that has teeth with pictures, and the dentist never chose a length, the film is told tooth by tooth
  useEffect(() => {
    if (suggestedOnce.current || story.status !== 'ready') return;
    suggestedOnce.current = true;
    if (caseRef.current.videoStudio?.length) return;
    if (!story.kit.input.teeth.some((t) => t.photos.length > 0)) return;
    setChoices((p) => ({ ...p, length: 'story' }));
    setSuggested(true);
  }, [story]);

  // ---------------------------------------------------------------- the film these choices make
  const film = useMemo(() => {
    if (story.status !== 'ready') return null;
    const { kit, pieces } = story;
    try {
      const helloOpt = hello ? { seconds: helloSeconds(hello), aspect: hello.w > 0 && hello.h > 0 ? hello.w / hello.h : 9 / 16 } : null;
      const { base, board } = boardOf(kit, pieces, { ...choices, hello: helloOpt });
      // how long each length would make this case (the chosen one is the film itself)
      const seconds = Object.fromEntries(STUDIO_LENGTHS.map((l) => [l, l === choices.length ? board.duration : boardOf(kit, pieces, { ...choices, hello: helloOpt, length: l }).board.duration])) as Record<(typeof STUDIO_LENGTHS)[number], number>;
      return { base, board, outline: pieces.outline(board) as OutlineScene[], baseOutline: pieces.outline(base) as OutlineScene[], seconds, teeth: kit.input.teeth.filter((t) => t.photos.length > 0).length };
    } catch {
      return null;
    }
  }, [story, choices, hello]);

  // ---------------------------------------------------------------- what it will cost
  const sample = isSample(c);
  const cost: VideoCostPlan = useMemo(() => planVideoCost(claims, c, Date.now()), [claims, c]);
  const clean: CleanCostPlan | null = useMemo(() => (choices.brandLine ? null : planCleanCost(claims, c, Date.now(), videoTakesCase(cost))), [choices.brandLine, claims, c, cost]);
  const needsCharge = !sample && cost.kind !== 'paid';
  const needsClean = !sample && clean !== null && clean.kind !== 'paid';
  const working = state.kind === 'working';
  /** Making is allowed: there are pictures and a film, nothing is running, and a first make (of the video, or of the clean version) has a connection and an allowance. */
  const canMake =
    !ready.missing && film !== null && !working && !((needsCharge || needsClean) && !online) && cost.kind !== 'blocked' && clean?.kind !== 'blocked';

  /** Try again after the studio could not read the case. */
  const reload = useCallback(() => setNonce((n) => n + 1), []);

  const update = useCallback((fn: (prev: StudioChoices) => StudioChoices) => setChoices((prev) => fn(prev)), []);

  const set = (next: VideoState) => {
    if (alive.current) setState(next);
  };

  // ---------------------------------------------------------------- making it
  const run = useCallback(async () => {
    // The sound must start from the tap: the audio context is made here, before anything is waited for.
    const audio = choices.mood !== 'none' || hello?.hasAudio ? newAudio() : null;
    const ctrl = new AbortController();
    abort.current = ctrl;
    setLine(null);
    flush();
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    set({ kind: 'working', phase: 'checking', fraction: 0, secondsLeft: null, paused: false });
    const end = beginBusy('video');
    let counted = false;
    let usedPath: 'recorder' | undefined;
    try {
      const live = useEditor.getState().c ?? caseRef.current;
      // Photos that came back from Google Drive as small previews must be complete before anything is charged or drawn.
      try {
        await ensureFullPhotos(live.id);
      } catch {
        set({ kind: 'problem', problem: { code: 'pictures_unreadable' } });
        return;
      }
      await useEditor.getState().refreshPhotos();
      const all = useEditor.getState().photos;
      const unreadable = await unreadableOf(
        all.filter((p) => p.category !== 'unused'),
        { parts: ['blob'] },
      );
      if (unreadable.length) {
        requestHealthCheck('export');
        set({ kind: 'problem', problem: { code: 'pictures_unreadable' } });
        return;
      }
      if (ctrl.signal.aborted) throw new DOMException('cancelled', 'AbortError');

      // The first video of a case is charged by the server (online); making it again, and the sample, ask nothing.
      if (!isSample(live)) {
        const paid = await ensureVideoCharged(useEditor.getState().c ?? live);
        if (!paid.ok) {
          if (paid.why === 'offline') set({ kind: 'problem', problem: { code: 'offline' } });
          else if (paid.why === 'no_allowance') set({ kind: 'problem', problem: { code: 'blocked', reason: paid.reason } });
          else set({ kind: 'problem', problem: { code: 'charge_error' } });
          return;
        }
        if (paid.charge) await commitVideoCharge(live.id, { chargedAt: paid.charge.chargedAt });
        counted = true;
        // Removing the CaseCapture line costs one case more, once per case (a clean version of the same case again is free).
        if (!choices.brandLine) {
          const gone = await ensureVideoCleanCharged(useEditor.getState().c ?? live);
          if (!gone.ok) {
            if (gone.why === 'offline') set({ kind: 'problem', problem: { code: 'clean_offline' } });
            else if (gone.why === 'no_allowance') set({ kind: 'problem', problem: { code: 'clean_blocked' } });
            else set({ kind: 'problem', problem: { code: 'clean_error' } });
            return;
          }
          if (gone.charge) await commitVideoCleanCharge(live.id, { chargedAt: gone.charge.chargedAt });
        }
      }
      if (ctrl.signal.aborted) throw new DOMException('cancelled', 'AbortError');

      const { makeVideoOfCase } = await import('../make');
      const forced = retryWay.current.caseId === live.id ? retryWay.current.path : undefined;
      usedPath = forced;
      const made = await makeVideoOfCase({
        c: useEditor.getState().c ?? live,
        sp,
        photos: all,
        format: choices.format,
        lang,
        audio,
        style: choices.style,
        length: choices.length,
        mood: choices.mood,
        brandLine: choices.brandLine,
        characters: choices.characters,
        hello: hello ? clipOfRow(hello) : null,
        edits: choices.edits,
        path: forced,
        signal: ctrl.signal,
        onProgress: (p) => set({ kind: 'working', phase: p.phase === 'prepare' ? 'prepare' : p.phase, fraction: p.fraction, secondsLeft: p.secondsLeft, paused: p.paused }),
      });
      const name = videoFileName(live, made.container);
      const file: DeliverFile = { name, mime: made.blob.type || (made.container === 'mp4' ? 'video/mp4' : 'video/webm'), data: made.blob };
      const url = URL.createObjectURL(made.blob);
      urlRef.current = url;
      retryWay.current = { caseId: '', path: undefined, detail: '' };
      set({ kind: 'done', url, file, seconds: Math.round(made.seconds), format: made.format, container: made.container, music: made.music, way: made.path, bitrate: made.bitrate });
      console.info(`[case video] made: ${made.path}, ${(made.bitrate / 1e6).toFixed(1)} Mbps, ${made.width}x${made.height}, ${made.container}, ${Math.round(made.bytes / 1024)} KB`);
      if (!isSample(live)) {
        void trackFeature('case_video_made', live.specialty);
        void trackFeature(`case_video_style_${choices.style}` as Feature);
        if (!choices.brandLine) void trackFeature('case_video_clean');
      }
    } catch (e) {
      const code = (e as { code?: string }).code;
      let detail = errorDetail(e);
      const caseId = (useEditor.getState().c ?? caseRef.current).id;
      if ((e as Error)?.name === 'AbortError' || code === 'cancelled') set({ kind: 'cancelled' });
      else if (code === 'unsupported' && !usedPath) set({ kind: 'problem', problem: { code: 'unsupported' } });
      else if (code === 'picture_failed') {
        console.warn('[case video] picture failed:', detail);
        reportVideoFailed({ code: 'picture_failed', detail, counted, path: usedPath ? 'recorder' : 'auto', sample });
        set({ kind: 'problem', problem: { code: 'picture_failed', counted, detail } });
      } else {
        // The browser's recorder was asked for and is not there: the first failure is the real reason, and the next try is free to use any way.
        if (code === 'unsupported') detail = retryWay.current.detail || detail;
        console.warn('[case video] failed:', detail);
        reportVideoFailed({ code: 'failed', detail, counted, path: usedPath ? 'recorder' : 'auto', sample });
        // the next try uses the other way: after a first failure the recorder, after a failure of the recorder anything (the engine's own choice)
        retryWay.current = { caseId, path: usedPath ? undefined : 'recorder', detail };
        set({ kind: 'problem', problem: { code: 'failed', counted, detail } });
      }
    } finally {
      end();
      abort.current = null;
      if (audio && audio.state !== 'closed') void audio.close().catch(() => undefined);
    }
  }, [choices, flush, hello, lang, sp]);

  /** The "Make the video" tap: a face photo in the film asks for the consent reminder first. */
  const start = useCallback(() => {
    if (!canMake) return;
    if (ready.hasFace && !isSample(caseRef.current)) {
      setState({ kind: 'consent' });
      return;
    }
    void run();
  }, [canMake, ready.hasFace, run]);

  const confirmConsent = useCallback(() => {
    void run();
  }, [run]);
  const closeConsent = useCallback(() => setState({ kind: 'idle' }), []);
  const cancel = useCallback(() => abort.current?.abort(), []);
  /** Back to the studio with every choice kept ("Make another version"). */
  const reset = useCallback(() => {
    setLine(null);
    setState({ kind: 'idle' });
  }, []);

  /** Share (the phone's share sheet with the file) or save/download; says what happened. */
  const deliver = useCallback(
    async (how: 'share' | 'save') => {
      if (state.kind !== 'done') return;
      const platform = detectPlatform();
      const action = how === 'share' ? 'share' : platform.canSavePicker ? 'save' : 'download';
      const r = await runAction(action, state.file);
      if (!alive.current) return;
      setLine({ how: r.how, hint: r.hint });
      if (isDelivered(r) && !isSample(caseRef.current)) void trackFeature('case_video_shared', caseRef.current.specialty);
    },
    [state],
  );
  const platform = useMemo(() => detectPlatform(), []);
  const canShare = state.kind === 'done' && platform.canShareFile(state.file.mime, state.file.name);

  return { state, ready, cost, clean, sample, choices, update, hello, keepHello: keepHelloClip, removeHello: removeHelloClip, story, film, suggested: suggested && choices.length === 'story', online, canMake, needsCharge, needsClean, start, confirmConsent, closeConsent, cancel, reset, reload, deliver, canShare, line, lang, flush };
}

export type VideoStudio = ReturnType<typeof useVideoStudio>;
export type FilmView = NonNullable<VideoStudio['film']>;
export type { Storyboard };

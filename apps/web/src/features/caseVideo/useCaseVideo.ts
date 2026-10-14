import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CaseVideoFormat } from '@casecapture/shared';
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
import { isSample } from '@/features/sample/flag';
import { ensureVideoCharged } from '@/features/sync/onlineCharge';
import { trackFeature } from '@/features/sync/caseEvents';
import { commitVideoCharge } from './commit';
import { planVideoCost, type VideoCostPlan } from './cost';

/**
 * The state of one case's video card: what it will cost, what is missing, and the steps of making it (a consent reminder for faces, the charge, the pictures, the
 * film, the finished file). The film's engine is loaded with `import()` only when "Make the video" is tapped, so this file is light.
 */

export type VideoProblem =
  | { code: 'offline' }
  | { code: 'charge_error' }
  | { code: 'blocked'; reason: 'trial_exhausted' | 'limit_reached' }
  | { code: 'unsupported' }
  | { code: 'pictures_unreadable' }
  | { code: 'picture_failed'; counted: boolean }
  | { code: 'failed'; counted: boolean };

export type VideoState =
  | { kind: 'idle' }
  /** A face photo may be in the film: the consent reminder is open. */
  | { kind: 'consent' }
  | { kind: 'working'; phase: 'checking' | 'prepare' | 'record' | 'finish'; fraction: number; secondsLeft: number | null; paused: boolean }
  | { kind: 'done'; url: string; file: DeliverFile; seconds: number; format: CaseVideoFormat; container: 'mp4' | 'webm'; music: boolean }
  | { kind: 'problem'; problem: VideoProblem }
  | { kind: 'cancelled' };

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

export function useCaseVideo(c: CaseRecord, sp: Specialty, photos: readonly PhotoRecord[]) {
  const { i18n } = useTranslation();
  const lang: 'en' | 'ar' = i18n.language === 'ar' ? 'ar' : 'en';
  const claims = useSession((s) => s.licence);
  const [state, setState] = useState<VideoState>({ kind: 'idle' });
  const [format, setFormat] = useState<CaseVideoFormat>('story');
  const [music, setMusic] = useState(true);
  const [online, setOnline] = useState(isOnline());
  const [line, setLine] = useState<DeliverLine | null>(null);
  const abort = useRef<AbortController | null>(null);
  const alive = useRef(true);
  const urlRef = useRef<string | null>(null);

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
    };
  }, []);

  const ready = useMemo(() => videoReadiness(c, sp, photos), [c, sp, photos]);
  const sample = isSample(c);
  const cost: VideoCostPlan = useMemo(() => planVideoCost(claims, c, Date.now()), [claims, c]);
  const needsCharge = !sample && cost.kind !== 'paid';
  const working = state.kind === 'working';
  /** Making is allowed: there are pictures, nothing is running, and a first make has a connection and an allowance. */
  const canMake = !ready.missing && !working && !(needsCharge && !online) && cost.kind !== 'blocked';

  const set = (next: VideoState) => {
    if (alive.current) setState(next);
  };

  const run = useCallback(async () => {
    // The sound must start from the tap: the audio context is made here, before anything is waited for.
    const audio = music ? newAudio() : null;
    const ctrl = new AbortController();
    abort.current = ctrl;
    setLine(null);
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    set({ kind: 'working', phase: 'checking', fraction: 0, secondsLeft: null, paused: false });
    const end = beginBusy('video');
    let counted = false;
    try {
      const live = useEditor.getState().c ?? c;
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
      }
      if (ctrl.signal.aborted) throw new DOMException('cancelled', 'AbortError');

      const { makeVideoOfCase } = await import('./make');
      const made = await makeVideoOfCase({
        c: useEditor.getState().c ?? live,
        sp,
        photos: all,
        format,
        lang,
        audio,
        mood: music ? 'calm' : 'none',
        signal: ctrl.signal,
        onProgress: (p) => set({ kind: 'working', phase: p.phase === 'prepare' ? 'prepare' : p.phase, fraction: p.fraction, secondsLeft: p.secondsLeft, paused: p.paused }),
      });
      const name = videoFileName(live, made.container);
      const file: DeliverFile = { name, mime: made.blob.type || (made.container === 'mp4' ? 'video/mp4' : 'video/webm'), data: made.blob };
      const url = URL.createObjectURL(made.blob);
      urlRef.current = url;
      set({ kind: 'done', url, file, seconds: Math.round(made.seconds), format: made.format, container: made.container, music: made.music });
      if (!isSample(live)) void trackFeature('case_video_made', live.specialty);
    } catch (e) {
      const code = (e as { code?: string }).code;
      if ((e as Error)?.name === 'AbortError' || code === 'cancelled') set({ kind: 'cancelled' });
      else if (code === 'unsupported') set({ kind: 'problem', problem: { code: 'unsupported' } });
      else if (code === 'picture_failed') set({ kind: 'problem', problem: { code: 'picture_failed', counted } });
      else set({ kind: 'problem', problem: { code: 'failed', counted } });
    } finally {
      end();
      abort.current = null;
      if (audio && audio.state !== 'closed') void audio.close().catch(() => undefined);
    }
  }, [c, sp, format, lang, music]);

  /** The "Make the video" tap: a face photo in the film asks for the consent reminder first. */
  const start = useCallback(() => {
    if (!canMake) return;
    if (ready.hasFace && !isSample(c)) {
      setState({ kind: 'consent' });
      return;
    }
    void run();
  }, [canMake, ready.hasFace, c, run]);

  const confirmConsent = useCallback(() => {
    void run();
  }, [run]);
  const closeConsent = useCallback(() => setState({ kind: 'idle' }), []);
  const cancel = useCallback(() => abort.current?.abort(), []);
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
      if (isDelivered(r) && !isSample(c)) void trackFeature('case_video_shared', c.specialty);
    },
    [state, c],
  );
  const platform = useMemo(() => detectPlatform(), []);
  const canShare = state.kind === 'done' && platform.canShareFile(state.file.mime, state.file.name);

  return { state, ready, cost, sample, format, setFormat, music, setMusic, online, canMake, needsCharge, start, confirmConsent, closeConsent, cancel, reset, deliver, canShare, line, lang };
}

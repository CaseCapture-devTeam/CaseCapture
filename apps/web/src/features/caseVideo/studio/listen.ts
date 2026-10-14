import { useCallback, useEffect, useRef, useState } from 'react';
import type { MusicMood } from '@/features/export/video/types';

/**
 * "Listen for 5 seconds": a taste of each music mood, made on the device from the same recipe as the film's music, played through the speakers. One mood at a time; a second tap
 * (or another mood) stops it. The sound is calculated once per mood and kept for the visit. The audio context is made inside the tap (a phone only lets sound start from a tap).
 */

export const SAMPLE_SECONDS = 5;

export type ListenState = { mood: MusicMood | null; preparing: boolean; failed: boolean };

const pcmCache = new Map<MusicMood, import('@/features/export/video/music').Pcm>();

export function useMoodSample() {
  const [state, setState] = useState<ListenState>({ mood: null, preparing: false, failed: false });
  const ac = useRef<AudioContext | null>(null);
  const src = useRef<AudioBufferSourceNode | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const run = useRef(0);
  const alive = useRef(true);

  const stop = useCallback(() => {
    run.current++;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    try {
      src.current?.stop();
    } catch {
      /* never started */
    }
    src.current = null;
    const ctx = ac.current;
    ac.current = null;
    if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => undefined);
    if (alive.current) setState({ mood: null, preparing: false, failed: false });
  }, []);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stop();
    };
  }, [stop]);

  const toggle = useCallback(
    async (mood: MusicMood) => {
      if (mood === 'none') return;
      if (state.mood === mood) {
        stop();
        return;
      }
      stop();
      const mine = run.current;
      let ctx: AudioContext;
      try {
        const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) throw new Error('no audio');
        ctx = new Ctor();
        void ctx.resume().catch(() => undefined);
      } catch {
        setState({ mood: null, preparing: false, failed: true });
        return;
      }
      ac.current = ctx;
      setState({ mood, preparing: !pcmCache.has(mood), failed: false });
      try {
        let pcm = pcmCache.get(mood);
        if (!pcm) {
          const { synthesizeAsync } = await import('@/features/export/video/music');
          pcm = await synthesizeAsync({ mood, duration: SAMPLE_SECONDS, cues: [] });
          pcmCache.set(mood, pcm);
        }
        if (run.current !== mine || !alive.current) return;
        const buffer = ctx.createBuffer(2, pcm.left.length, pcm.sampleRate);
        buffer.copyToChannel(pcm.left as Float32Array<ArrayBuffer>, 0);
        buffer.copyToChannel(pcm.right as Float32Array<ArrayBuffer>, 1);
        const node = ctx.createBufferSource();
        node.buffer = buffer;
        node.connect(ctx.destination);
        src.current = node;
        node.start();
        setState({ mood, preparing: false, failed: false });
        timer.current = setTimeout(() => {
          if (run.current === mine) stop();
        }, SAMPLE_SECONDS * 1000 + 200);
      } catch {
        if (run.current === mine && alive.current) {
          stop();
          setState({ mood: null, preparing: false, failed: true });
        }
      }
    },
    [state.mood, stop],
  );

  return { ...state, toggle, stop };
}

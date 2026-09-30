import { create } from 'zustand';
import { ADMIN_SUPPORT_SUMMARY_MS } from '@casecapture/shared';
import { adminApi } from './api';
import { shouldBeep } from './supportLogic';

/** The console's unread count for the support inbox: a menu badge, the "(n)" in the tab title and an optional soft sound. */

const SOUND_KEY = 'cc.console.support.sound';

function readSound(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) === '1';
  } catch {
    return false;
  }
}

interface SupportBadgeState {
  /** Conversations with messages nobody has opened; null = not known yet. */
  unread: number | null;
  needsHuman: number;
  soundOn: boolean;
  setSound: (on: boolean) => void;
  /** Bumped when the inbox page changes something (it refreshes the badge at once). */
  refresh: () => Promise<void>;
}

// Browsers only allow sound after the person has touched the page; until then the beep stays silent.
let gestured = false;
let audio: AudioContext | null = null;

export function playBeep() {
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    audio ??= new Ctor();
    if (audio.state === 'suspended') void audio.resume();
    const now = audio.currentTime;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.exponentialRampToValueAtTime(660, now + 0.18);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.12, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
    osc.connect(gain).connect(audio.destination);
    osc.start(now);
    osc.stop(now + 0.32);
  } catch {
    /* no sound is not a problem */
  }
}

export const useSupportBadge = create<SupportBadgeState>((set, get) => ({
  unread: null,
  needsHuman: 0,
  soundOn: readSound(),
  setSound(on) {
    try {
      localStorage.setItem(SOUND_KEY, on ? '1' : '0');
    } catch {
      /* ignore */
    }
    gestured = true; // the click that turned it on is the gesture
    set({ soundOn: on });
    if (on) playBeep();
  },
  async refresh() {
    try {
      const s = await adminApi.support.summary();
      const prev = get().unread;
      set({ unread: s.unreadThreads, needsHuman: s.needsHuman });
      if (shouldBeep(prev, s.unreadThreads, { soundOn: get().soundOn, gestured })) playBeep();
    } catch {
      /* the badge is a nicety */
    }
  },
}));

/** Ask for the unread count every 15 s while the tab is visible. Returns the stop function. */
export function startSupportBadgePolling(): () => void {
  const mark = () => {
    gestured = true;
  };
  window.addEventListener('pointerdown', mark, { once: true });
  window.addEventListener('keydown', mark, { once: true });
  const tick = () => {
    if (document.visibilityState === 'visible') void useSupportBadge.getState().refresh();
  };
  tick();
  const id = window.setInterval(tick, ADMIN_SUPPORT_SUMMARY_MS);
  document.addEventListener('visibilitychange', tick);
  return () => {
    window.clearInterval(id);
    document.removeEventListener('visibilitychange', tick);
    window.removeEventListener('pointerdown', mark);
    window.removeEventListener('keydown', mark);
  };
}

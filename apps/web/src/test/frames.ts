import { vi } from 'vitest';

/**
 * Animation frames under the test's control. The reorder gesture does its work once per frame (it only records the pointer on
 * `pointermove`), so a test that moves the pointer calls `flushFrame()` to let one frame pass. With fake timers on, a frame is
 * simply 16 ms of fake time; otherwise the frames requested through `requestAnimationFrame` are queued here and run by hand.
 */
let queue = new Map<number, FrameRequestCallback>();
let next = 1;
let saved: { raf: typeof requestAnimationFrame; caf: typeof cancelAnimationFrame } | null = null;

export function installFrames() {
  queue = new Map();
  saved = { raf: window.requestAnimationFrame, caf: window.cancelAnimationFrame };
  window.requestAnimationFrame = (cb) => {
    const id = next++;
    queue.set(id, cb);
    return id;
  };
  window.cancelAnimationFrame = (id) => void queue.delete(id);
}

export function removeFrames() {
  if (!saved) return;
  window.requestAnimationFrame = saved.raf;
  window.cancelAnimationFrame = saved.caf;
  saved = null;
  queue.clear();
}

/** Let one animation frame pass (call it inside `act`). */
export function flushFrame() {
  if (vi.isFakeTimers()) {
    vi.advanceTimersByTime(16);
    return;
  }
  const due = [...queue.values()];
  queue.clear();
  for (const cb of due) cb(performance.now());
}

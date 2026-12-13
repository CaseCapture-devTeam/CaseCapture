import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppConfig } from '@/features/appconfig/store';
import { haptic } from './haptics';
import { setMotionSetting } from '@/features/motion/motion';

const vibrate = vi.fn(() => true);

function reduced(on: boolean) {
  setMotionSetting('auto', { fromAccount: true });
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: on && q.includes('prefers-reduced-motion'), addEventListener: () => undefined, removeEventListener: () => undefined }));
  window.matchMedia = globalThis.matchMedia;
}

beforeEach(() => {
  vibrate.mockClear();
  Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true, writable: true });
  useAppConfig.setState({ config: null });
  reduced(false);
});
afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'vibrate');
});

describe('haptic', () => {
  it('vibrates once, briefly, for a tick and in a short pattern for a success', () => {
    expect(haptic('tick')).toBe(true);
    expect(vibrate).toHaveBeenLastCalledWith(12);
    expect(haptic('success')).toBe(true);
    expect(vibrate).toHaveBeenLastCalledWith([14, 50, 24]);
  });

  it('does nothing when Motion is set to Off', () => {
    setMotionSetting('off', { fromAccount: true });
    expect(haptic()).toBe(false);
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('still ticks on a phone that asks for less motion (Auto means gentle there, not still)', () => {
    reduced(true);
    expect(haptic()).toBe(true);
    expect(vibrate).toHaveBeenCalled();
  });

  it('does nothing when the owner switched celebrations off', () => {
    useAppConfig.setState({ config: { engagement: { celebrations: false } } as never });
    expect(haptic()).toBe(false);
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('is quiet on a device without a vibration motor, and when the call throws', () => {
    Reflect.deleteProperty(navigator, 'vibrate');
    expect(haptic()).toBe(false);
    Object.defineProperty(navigator, 'vibrate', { value: () => { throw new Error('blocked'); }, configurable: true, writable: true });
    expect(haptic()).toBe(false);
  });
});

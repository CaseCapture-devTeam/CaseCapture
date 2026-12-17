import { afterEach, describe, expect, it } from 'vitest';
import { deviceMemoryGb, importConcurrency, isLowMemory, usedHeapMb, wantsLightSorter } from './memory';

const setMem = (v: number | undefined) => Object.defineProperty(navigator, 'deviceMemory', { value: v, configurable: true });
const setUa = (ua: string) => Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true });
const baseUa = navigator.userAgent;

afterEach(() => {
  Reflect.deleteProperty(navigator, 'deviceMemory');
  setUa(baseUa);
});

describe('memory classes', () => {
  it('imports one photo at a time on 4 GB or less, else two', () => {
    setMem(4);
    expect(isLowMemory()).toBe(true);
    expect(importConcurrency()).toBe(1);
    setMem(2);
    expect(importConcurrency()).toBe(1);
    setMem(8);
    expect(importConcurrency()).toBe(2);
    setMem(undefined);
    expect(deviceMemoryGb()).toBeNull();
    expect(importConcurrency()).toBe(2);
  });

  it('the light sorter is for under 6 GB, and for an Android device that does not say', () => {
    setMem(4);
    expect(wantsLightSorter()).toBe(true);
    setMem(8);
    expect(wantsLightSorter()).toBe(false);
    setMem(undefined);
    setUa('Mozilla/5.0 (Linux; Android 12; HUAWEI MatePad) AppleWebKit/537.36 Chrome/120 Safari/537.36');
    expect(wantsLightSorter()).toBe(true);
    setUa('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120');
    expect(wantsLightSorter()).toBe(false);
  });

  it('the heap reading is in megabytes when the browser has one, else null', () => {
    expect(usedHeapMb()).toBeNull();
    Object.defineProperty(performance, 'memory', { value: { usedJSHeapSize: 150 * 1048576 }, configurable: true });
    expect(usedHeapMb()).toBe(150);
    Reflect.deleteProperty(performance, 'memory');
  });
});

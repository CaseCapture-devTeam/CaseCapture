import { beforeEach, describe, expect, it } from 'vitest';
import { INTERRUPTED_KEY, INTERRUPTED_MAX_AGE_MS, clearInterruptedJobs, kindsOfBusy, noteInterruptedJobs, takeInterruptedJobs } from './interruptedJobs';

beforeEach(() => {
  window.sessionStorage.clear();
  window.history.pushState({}, '', '/cases/abc123def456/export');
});

describe('kindsOfBusy', () => {
  it('names video and export, calls every other long job "other", and lists each once', () => {
    expect(kindsOfBusy(['video', 'export', 'photos', 'backup', 'video'])).toEqual(['video', 'export', 'other']);
    expect(kindsOfBusy([])).toEqual([]);
  });
});

describe('the note of a job the update cut off', () => {
  it('is written with where the job was started, and read once', () => {
    noteInterruptedJobs(['video']);
    expect(takeInterruptedJobs()).toEqual({ kinds: ['video'], path: '/cases/abc123def456/export' });
    expect(takeInterruptedJobs()).toBeNull();
    expect(window.sessionStorage.getItem(INTERRUPTED_KEY)).toBeNull();
  });

  it('is not written when no long job runs', () => {
    noteInterruptedJobs([]);
    expect(window.sessionStorage.getItem(INTERRUPTED_KEY)).toBeNull();
  });

  it('is forgotten when old, damaged or pointing outside the app', () => {
    noteInterruptedJobs(['export'], 1000);
    expect(takeInterruptedJobs(1000 + INTERRUPTED_MAX_AGE_MS + 1)).toBeNull();
    window.sessionStorage.setItem(INTERRUPTED_KEY, '{not json');
    expect(takeInterruptedJobs()).toBeNull();
    window.sessionStorage.setItem(INTERRUPTED_KEY, JSON.stringify({ kinds: ['video'], path: 'https://evil.example', at: Date.now() }));
    expect(takeInterruptedJobs()).toBeNull();
    window.sessionStorage.setItem(INTERRUPTED_KEY, JSON.stringify({ kinds: ['bogus'], path: '/x', at: Date.now() }));
    expect(takeInterruptedJobs()).toBeNull();
  });

  it('can be taken back when the reload did not happen', () => {
    noteInterruptedJobs(['video']);
    clearInterruptedJobs();
    expect(takeInterruptedJobs()).toBeNull();
  });
});

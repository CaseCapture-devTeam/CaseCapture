import { describe, expect, it } from 'vitest';
import { BEATS, FEATURED_SPECIALTIES, FILM_SECONDS, FILM_SPECIALTIES, FIRST_STORY_BEAT, isFilmSpecialty } from './beats';
import { advance, clampIndex, fillOf, isLast, lastIndex, START } from './logic';

describe('the story of the film', () => {
  it('opens with the finished result, closes on the call to action, and runs about half a minute', () => {
    expect(BEATS[0]!.id).toBe('result');
    expect(BEATS.at(-1)!.id).toBe('end');
    expect(BEATS.at(-1)!.ms).toBe(0); // the last card stays
    expect(BEATS.slice(0, -1).every((b) => b.ms > 0)).toBe(true);
    expect(FILM_SECONDS).toBeGreaterThanOrEqual(20);
    expect(FILM_SECONDS).toBeLessThanOrEqual(32);
    expect(BEATS[FIRST_STORY_BEAT]!.id).toBe('photos');
  });

  it('keeps the order of the owner’s list: photos, findings, plan, files, patient', () => {
    expect(BEATS.map((b) => b.id)).toEqual(['result', 'photos', 'findings', 'plan', 'files', 'patient', 'end']);
  });

  it('shows five specialties first and every featured one has a drawn sample', () => {
    expect(FEATURED_SPECIALTIES).toEqual(['ortho', 'implant', 'cosmetic', 'endo', 'prostho']);
    for (const id of FEATURED_SPECIALTIES) expect(isFilmSpecialty(id), id).toBe(true);
    expect(FILM_SPECIALTIES).toHaveLength(15);
    expect(isFilmSpecialty('nonsense')).toBe(false);
    expect(isFilmSpecialty(undefined)).toBe(false);
  });
});

describe('the clock', () => {
  it('moves inside a beat, then into the next one, carrying the leftover time over', () => {
    expect(advance(START, 1000)).toEqual({ index: 0, t: 1000 });
    expect(advance({ index: 0, t: 2500 }, 300)).toEqual({ index: 1, t: 200 });
  });

  it('can cross several short beats at once and stops on the last one for good', () => {
    const end = advance(START, 10 * 60_000);
    expect(end.index).toBe(lastIndex);
    expect(isLast(end)).toBe(true);
    expect(advance(end, 5000)).toEqual(end);
  });

  it('waits at the end of the first beat while the pictures are not ready', () => {
    expect(advance({ index: 0, t: 2500 }, 400, true)).toEqual({ index: 0, t: BEATS[0]!.ms });
    // ... and carries on once they are
    expect(advance({ index: 0, t: BEATS[0]!.ms }, 100, false).index).toBe(1);
  });

  it('turns a beat number from outside into a beat of the film', () => {
    expect(clampIndex(3)).toBe(3);
    expect(clampIndex(-4)).toBe(0);
    expect(clampIndex(99)).toBe(lastIndex);
    expect(clampIndex(2.9)).toBe(2);
    expect(clampIndex(Number.NaN)).toBe(0);
  });

  it('tells how much of each segment is filled', () => {
    const p = { index: 2, t: BEATS[2]!.ms / 2 };
    expect(fillOf(p, 0)).toBe(1);
    expect(fillOf(p, 1)).toBe(1);
    expect(fillOf(p, 2)).toBeCloseTo(0.5);
    expect(fillOf(p, 3)).toBe(0);
    expect(fillOf({ index: lastIndex, t: 0 }, lastIndex)).toBe(1);
  });
});

import { describe, expect, it } from 'vitest';
import { stableSuggestions } from './stableSuggestions';

const presets = ['Upper crowding', 'Increased overjet', 'Deep bite', 'Spacing', 'Crossbite', 'Gummy smile', 'Class II'];

describe('diagnosis suggestion chips', () => {
  it('keep the catalogue order instead of moving the last tapped one', () => {
    expect(stableSuggestions(presets, [], 6)).toEqual(presets.slice(0, 6));
  });

  it('leave out findings already in the case, ignoring case', () => {
    expect(stableSuggestions(presets, ['upper CROWDING'], 6)).toEqual(['Increased overjet', 'Deep bite', 'Spacing', 'Crossbite', 'Gummy smile', 'Class II']);
  });

  it('cap the number shown', () => {
    expect(stableSuggestions(presets, [], 2)).toEqual(['Upper crowding', 'Increased overjet']);
  });
});

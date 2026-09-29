import { describe, expect, it } from 'vitest';
import { classifyByName, correctedCategory, nameHint } from './classifier';

describe('classifyByName', () => {
  it('recognises panoramic X-rays', () => {
    expect(classifyByName('IMG_OPG_01.jpg')).toBe('opg');
    expect(classifyByName('panoramic scan.png')).toBe('opg');
  });

  it('recognises cephalometric X-rays', () => {
    expect(classifyByName('Lateral Ceph.png')).toBe('ceph');
  });

  it('recognises other radiographs', () => {
    expect(classifyByName('bitewing1.jpg')).toBe('rad');
    expect(classifyByName('periapical_2.jpg')).toBe('rad');
  });

  it('recognises before/after treatment photos', () => {
    expect(classifyByName('final result.jpg')).toBe('final');
    expect(classifyByName('before treatment.jpg')).toBe('during');
  });

  it('recognises intraoral and extraoral photos', () => {
    expect(classifyByName('occlusal view.jpg')).toBe('intra');
    expect(classifyByName('frontal smile.jpg')).toBe('face');
  });

  it('returns null for filenames with no descriptive hint', () => {
    expect(classifyByName('IMG_2031.jpg')).toBeNull();
    expect(classifyByName('DSC_0044.JPG')).toBeNull();
  });
});

describe('nameHint', () => {
  it('strips numbers, punctuation and the extension', () => {
    expect(nameHint('IMG_2031.jpg')).toBe('img');
    expect(nameHint('front smile 2.png')).toBe('front smile');
    expect(nameHint('DSC_0044.JPG')).toBe('dsc');
  });

  it('collapses extra whitespace', () => {
    expect(nameHint('Right   Buccal   (1).jpeg')).toBe('right buccal');
  });
});

describe('correctedCategory', () => {
  it('matches by descriptive filename hint, most recent correction wins', () => {
    const corrections = [
      { features: [0, 0], nameHint: 'front smile', to: 'intra' },
      { features: [0, 0], nameHint: 'front smile', to: 'extraoral' },
    ];
    expect(correctedCategory(null, 'front smile 3.jpg', corrections)).toBe('extraoral');
  });

  it('ignores generic filenames for the name-based match', () => {
    const corrections = [{ features: [0, 0], nameHint: 'img', to: 'intra' }];
    expect(correctedCategory(null, 'IMG_0002.jpg', corrections)).toBeNull();
  });

  it('falls back to nearest-neighbour feature matching within the distance threshold', () => {
    const corrections = [{ features: [0, 0, 0], nameHint: 'xyz', to: 'final' }];
    expect(correctedCategory([0, 0, 0.01], 'random.jpg', corrections)).toBe('final');
  });

  it('returns null when nothing is close enough', () => {
    const corrections = [{ features: [0, 0, 0], nameHint: 'xyz', to: 'final' }];
    expect(correctedCategory([1, 1, 1], 'random.jpg', corrections)).toBeNull();
    expect(correctedCategory(null, 'random.jpg', corrections)).toBeNull();
  });
});

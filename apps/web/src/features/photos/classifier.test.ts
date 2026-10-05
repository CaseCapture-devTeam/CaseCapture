import { describe, expect, it } from 'vitest';
import { classifyByName, correctedCategory, isGenericHint, nameHint } from './classifier';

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

describe('isGenericHint: camera and chat-app names teach nothing', () => {
  it('treats WhatsApp, camera, screenshot and bare-number names as generic', () => {
    for (const name of ['IMG-20260928-WA0027.jpg', 'IMG_1234.HEIC', 'PXL_20260930_101010.jpg', 'DSC01234.JPG', 'Screenshot_20260930_153012.jpg', '1000573940.jpg', 'WhatsApp Image 2026-09-28 at 10.12.03.jpeg', 'photo.jpg']) {
      expect(isGenericHint(nameHint(name)), name).toBe(true);
    }
  });

  it('keeps a real word as a hint', () => {
    for (const name of ['front smile 2.png', 'Right Buccal (1).jpeg', 'ceph tracing.png', 'IMG_2031 frontal.jpg']) {
      expect(isGenericHint(nameHint(name)), name).toBe(false);
    }
  });

  it('one corrected WhatsApp photo must not send every later WhatsApp photo to the same category', () => {
    const corrections = [{ features: [0, 0, 0], nameHint: 'img wa', to: 'opg' }];
    expect(correctedCategory([1, 1, 1], 'IMG-20260928-WA0035.jpg', corrections)).toBeNull();
    expect(correctedCategory(null, 'IMG-20260928-WA0035.jpg', corrections)).toBeNull();
    // the same correction still teaches by looks
    expect(correctedCategory([0, 0, 0.01], 'IMG-20260928-WA0035.jpg', corrections)).toBe('opg');
  });
});

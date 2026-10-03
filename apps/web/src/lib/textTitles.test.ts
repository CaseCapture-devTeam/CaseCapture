import { describe, expect, it } from 'vitest';
import { formatAge, formatDoctor } from './text';

describe('formatDoctor', () => {
  it('adds "Dr." in an English deck and "د." in an Arabic one', () => {
    expect(formatDoctor('Sara Hassan')).toBe('Dr. Sara Hassan');
    expect(formatDoctor('Sara Hassan', 'en')).toBe('Dr. Sara Hassan');
    expect(formatDoctor('سارة حسن', 'ar')).toBe('د. سارة حسن');
    expect(formatDoctor('  ', 'ar')).toBe('');
  });

  it('keeps a name that already starts with a doctor title, in either language', () => {
    for (const n of ['Dr Sara', 'Dr. Sara', 'DR. Sara', 'Prof. Sara', 'Doctor Sara', 'د. سارة', 'د سارة', 'د/ سارة', 'د.سارة', 'دكتور أحمد', 'دكتورة سارة', 'الدكتور أحمد', 'الدكتورة سارة', 'أ.د. أحمد', 'أستاذ دكتور أحمد']) {
      expect(formatDoctor(n, 'ar'), n).toBe(n);
      expect(formatDoctor(n, 'en'), n).toBe(n);
    }
  });

  it('does not mistake a name that merely starts with the same letters for a title', () => {
    expect(formatDoctor('Draper Smith')).toBe('Dr. Draper Smith');
    expect(formatDoctor('دينا علي', 'ar')).toBe('د. دينا علي');
    expect(formatDoctor('Prof Smith')).toBe('Prof Smith');
  });
});

describe('formatAge', () => {
  it('English is unchanged', () => {
    expect(formatAge('27')).toBe('27 years');
    expect(formatAge('27', 'en')).toBe('27 years');
    expect(formatAge('2.5')).toBe('2.5 years');
    expect(formatAge('8 Y 6 M', 'en')).toBe('8 Y 6 M');
    expect(formatAge('teen')).toBe('teen');
  });

  it('Arabic years with the right plural form', () => {
    expect(formatAge('1', 'ar')).toBe('سنة');
    expect(formatAge('2', 'ar')).toBe('سنتان');
    expect(formatAge('3', 'ar')).toBe('3 سنوات');
    expect(formatAge('10', 'ar')).toBe('10 سنوات');
    expect(formatAge('11', 'ar')).toBe('11 سنة');
    expect(formatAge('27', 'ar')).toBe('27 سنة');
    expect(formatAge('100', 'ar')).toBe('100 سنة');
    expect(formatAge('2.5', 'ar')).toBe('2.5 سنة');
  });

  it('Arabic years and months from the scanned-card form', () => {
    expect(formatAge('8 Y 6 M', 'ar')).toBe('8 سنوات و6 أشهر');
    expect(formatAge('8Y', 'ar')).toBe('8 سنوات');
    expect(formatAge('11 Y 1 M', 'ar')).toBe('11 سنة وشهر');
    expect(formatAge('2 Y 2 M', 'ar')).toBe('سنتان وشهران');
    expect(formatAge('5 M', 'ar')).toBe('5 أشهر');
    expect(formatAge('1 Y 11 M', 'ar')).toBe('سنة و11 شهرًا');
  });

  it('shows anything else as typed', () => {
    expect(formatAge('', 'ar')).toBe('');
    expect(formatAge('27 سنة', 'ar')).toBe('27 سنة');
    expect(formatAge('about 30', 'ar')).toBe('about 30');
  });
});

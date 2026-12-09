import { describe, expect, it } from 'vitest';
import type { OutputFormat } from '@/domain/types';
import { DRIVE_EXPORT_FORMATS, afterToggle, normalizeDriveFormats, pickForAutoSave } from './exportFormats';

const file = (format: OutputFormat) => ({ format, name: `x.${format}` });
const ALL: OutputFormat[] = ['pptx', 'pdf', 'html'];

describe('normalizeDriveFormats', () => {
  it('keeps a good choice, once each, in the app order', () => {
    expect(normalizeDriveFormats(['pdf'])).toEqual(['pdf']);
    expect(normalizeDriveFormats(['html', 'pptx'])).toEqual(['pptx', 'html']);
    expect(normalizeDriveFormats(['pdf', 'pdf', 'pptx'])).toEqual(['pptx', 'pdf']);
  });

  it('a missing, empty or damaged value means all three (an old settings object, an older app, a bad write)', () => {
    for (const bad of [undefined, null, [], 'pdf', 7, {}, ['docx'], [null], ['image']]) expect(normalizeDriveFormats(bad), JSON.stringify(bad)).toEqual(ALL);
  });

  it('drops unknown kinds but keeps the known ones', () => {
    expect(normalizeDriveFormats(['docx', 'pdf'])).toEqual(['pdf']);
  });

  it('the list of kinds is exactly PowerPoint, PDF and the web page', () => {
    expect([...DRIVE_EXPORT_FORMATS]).toEqual(ALL);
  });
});

describe('pickForAutoSave: every combination of ticked kinds against every set of generated files', () => {
  const picks: OutputFormat[][] = [['pptx'], ['pdf'], ['html'], ['pptx', 'pdf'], ['pptx', 'html'], ['pdf', 'html'], ALL];
  const made: OutputFormat[][] = [['pptx'], ['pdf'], ['html'], ['pptx', 'pdf'], ['pptx', 'html'], ['pdf', 'html'], ALL];
  for (const picked of picks) {
    for (const generated of made) {
      it(`ticked ${picked.join('+')} / made ${generated.join('+')}`, () => {
        const { send, skipped } = pickForAutoSave(generated.map(file), picked);
        expect(send.map((f) => f.format)).toEqual(generated.filter((f) => picked.includes(f)));
        expect(skipped).toEqual(ALL.filter((f) => generated.includes(f) && !picked.includes(f)));
      });
    }
  }

  it('keeps the order of the generated files and leaves them untouched', () => {
    const files = [file('html'), file('pptx'), file('pdf')];
    const { send } = pickForAutoSave(files, ['pptx', 'html']);
    expect(send).toEqual([files[0], files[1]]);
    expect(send[0]).toBe(files[0]);
  });

  it('with no stored choice (or a damaged one) every file is sent and nothing is skipped', () => {
    for (const none of [undefined, null, [], 'x']) {
      const { send, skipped } = pickForAutoSave(ALL.map(file), none);
      expect(send).toHaveLength(3);
      expect(skipped).toEqual([]);
    }
  });
});

describe('afterToggle', () => {
  it('unticking one of three leaves two', () => {
    expect(afterToggle(ALL, 'pdf', false)).toEqual({ driveExportFormats: ['pptx', 'html'] });
  });

  it('ticking one adds it back in the app order', () => {
    expect(afterToggle(['html'], 'pptx', true)).toEqual({ driveExportFormats: ['pptx', 'html'] });
    expect(afterToggle(['pptx', 'html'], 'pdf', true)).toEqual({ driveExportFormats: ALL });
  });

  it('unticking the last one turns the switch off and ticks all three again', () => {
    expect(afterToggle(['pdf'], 'pdf', false)).toEqual({ driveExportFormats: ALL, driveSaveExports: false });
  });

  it('works from a missing choice (all three)', () => {
    expect(afterToggle(undefined, 'html', false)).toEqual({ driveExportFormats: ['pptx', 'pdf'] });
  });
});

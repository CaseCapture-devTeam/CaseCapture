import { describe, expect, it } from 'vitest';
import { PERMANENT_FDI, PRIMARY_FDI } from '@/features/specialties/widgets/teeth/numbering';
import { ID_TEETH_MAX, optionOfKey, optionOfRowId, rowIdOf, rowIdOfKey, tailOf, teethOfRowId, teethOfTail } from './toothRows';

describe('the id of a row of the tooth chart', () => {
  it('an option with ONE row keeps the id every older version gave it (nothing to move)', () => {
    expect(rowIdOf('caries.deep', ['16', '46'], 1)).toBe('caries.deep');
  });

  it('an option with several rows adds the teeth of the row, in chart order', () => {
    expect(rowIdOf('caries.deep', ['46', '16'], 2)).toBe('caries.deep@16,46');
    expect(rowIdOf('caries.deep', ['26'], 3)).toBe('caries.deep@26');
  });

  it('a big row is a short code that names the same teeth (the id stays short whatever the row)', () => {
    const tail = tailOf(PERMANENT_FDI);
    expect(tail).toMatch(/^m[0-9a-f]{13}$/);
    expect(teethOfTail(tail)).toEqual([...PERMANENT_FDI]);
    expect(tailOf(PRIMARY_FDI)).toMatch(/^m/);
    expect(teethOfTail(tailOf(PRIMARY_FDI))).toEqual([...PRIMARY_FDI]);
    const nine = PERMANENT_FDI.slice(0, ID_TEETH_MAX + 1);
    expect(teethOfTail(tailOf(nine))).toEqual(nine);
    // the most teeth written out stay readable
    expect(tailOf(PERMANENT_FDI.slice(0, ID_TEETH_MAX))).toBe(PERMANENT_FDI.slice(0, ID_TEETH_MAX).join(','));
    // a mixed row (permanent and primary) round-trips too
    const mixed = ['16', '55', '36', '75', '11', '21', '22', '23', '51', '81'];
    expect(new Set(teethOfTail(tailOf(mixed)))).toEqual(new Set(mixed));
  });

  it('the same teeth always give the same id, whatever order they come in', () => {
    expect(tailOf(['46', '16', '26'])).toBe(tailOf(['26', '46', '16']));
    expect(tailOf(PERMANENT_FDI)).toBe(tailOf([...PERMANENT_FDI].reverse()));
  });

  it('reads an id back: its option, its teeth, and the point key it belongs to', () => {
    expect(optionOfRowId('caries.deep@16,46')).toBe('caries.deep');
    expect(optionOfRowId('caries.deep')).toBe('caries.deep');
    expect(teethOfRowId('caries.deep@16,46')).toEqual(['16', '46']);
    expect(teethOfRowId('caries.deep')).toBeUndefined();
    expect(teethOfRowId('caries.deep@zz')).toBeUndefined();
    expect(rowIdOfKey('i:teeth|caries.deep@16')).toBe('caries.deep@16');
    expect(rowIdOfKey('i:ceph|something')).toBeNull();
    expect(rowIdOfKey('c:words')).toBeNull();
    expect(optionOfKey('i:teeth|caries.deep@16,46')).toBe('caries.deep');
    expect(optionOfKey('i:teeth|caries.deep')).toBe('caries.deep');
    expect(optionOfKey('c:words')).toBeNull();
  });

  it('a row id stays inside what the plan chart and the point keys accept', () => {
    // the longest ids: a deep option on the biggest row
    const id = rowIdOf('periodontal.pocket.calculus', PERMANENT_FDI, 2);
    expect(id.length).toBeLessThanOrEqual(80);
    expect(`i:teeth|${id}`.length).toBeLessThanOrEqual(210);
  });
});

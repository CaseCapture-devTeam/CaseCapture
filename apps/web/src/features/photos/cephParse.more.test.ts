import { describe, expect, it } from 'vitest';
import { CEPH_KEYS, parseCeph, type CephKey, type CephParse } from './cephParse';

const values = (p: CephParse): Partial<Record<CephKey, number>> => Object.fromEntries(p.readings.map((r) => [r.key, r.value]));
const one = (label: string, value: string) => parseCeph(`${label} ${value}`);

describe('the measurements of the other analyses (Steiner, Tweed, McNamara, Ricketts, Downs, Jarabak)', () => {
  it('still knows the 13 measurements it always knew, in the same order, and more after them', () => {
    expect(CEPH_KEYS.slice(0, 13)).toEqual(['sna', 'snb', 'anb', 'wits', 'fma', 'snmp', 'lafh', 'u1sn', 'impa', 'interincisal', 'nla', 'eUpper', 'eLower']);
    expect(CEPH_KEYS.length).toBe(new Set(CEPH_KEYS).size);
    expect(CEPH_KEYS.length).toBeGreaterThan(40);
  });

  it.each([
    // Steiner and Tweed
    ['SND', 'snd', '77.5'], ['S-N-D', 'snd', '77.5'],
    ['U1-NA (deg)', 'u1na', '24.0 °'], ['U1 to NA angle', 'u1na', '24.0 °'], ['UI-NA', 'u1na', '24.0 °'],
    ['U1-NA (mm)', 'u1naMm', '5.5 mm'], ['U1 to NA distance', 'u1naMm', '5.5 mm'],
    ['L1-NB (deg)', 'l1nb', '27.0 °'], ['L1 to NB', 'l1nb', '27.0 °'], ['LI-NB angle', 'l1nb', '27.0 °'],
    ['L1-NB (mm)', 'l1nbMm', '5.0 mm'], ['L1 to NB distance', 'l1nbMm', '5.0 mm'],
    ['Occlusal plane to SN', 'occSn', '15.0 °'], ['Occ-SN', 'occSn', '15.0 °'], ['SN-OP', 'occSn', '15.0 °'],
    ['FMIA', 'fmia', '62.0 °'], ['FH-L1', 'fmia', '62.0 °'], ['L1-FH', 'fmia', '62.0 °'],
    // McNamara
    ['A to N-Perp', 'aNperp', '1.5 mm'], ['A-N perp', 'aNperp', '1.5 mm'], ['N Perp to A', 'aNperp', '1.5 mm'],
    ['Pog to N-Perp', 'pogNperp', '-3.0 mm'], ['Pg-N perp', 'pogNperp', '-3.0 mm'], ['N Perp to Pog', 'pogNperp', '-3.0 mm'],
    ['Co-A', 'coA', '92.0 mm'], ['Maxillary length', 'coA', '92.0 mm'], ['Effective midfacial length', 'coA', '92.0 mm'],
    ['Co-Gn', 'coGn', '121.0 mm'], ['Mandibular length', 'coGn', '121.0 mm'],
    ['Maxillomandibular differential', 'mmDiff', '29.0 mm'], ['Mx-Md difference', 'mmDiff', '29.0 mm'],
    ['LAFH (mm)', 'lafhMm', '67.0 mm'], ['ANS-Me (mm)', 'lafhMm', '67.0 mm'],
    // Ricketts and Downs
    ['Facial axis', 'facialAxis', '89.0 °'], ['Ba-N to Pt-Gn', 'facialAxis', '89.0 °'],
    ['Facial depth', 'facialDepth', '88.5 °'], ['Facial angle', 'facialDepth', '88.5 °'], ['FH to N-Pog', 'facialDepth', '88.5 °'],
    ['Lower face height (ANS-Xi-Pm)', 'lfhAngle', '46.0 °'], ['ANS-Xi-Pm', 'lfhAngle', '46.0 °'],
    ['Convexity', 'convexityMm', '2.5 mm'], ['Convexity of point A', 'convexityMm', '2.5 mm'], ['A to N-Pog', 'convexityMm', '2.5 mm'],
    ['Angle of convexity', 'convexityAngle', '3.0 °'], ['N-A-Pog', 'convexityAngle', '3.0 °'],
    ['L1 to A-Pog', 'l1apog', '1.5 mm'], ['L1-APog', 'l1apog', '1.5 mm'], ['Li-A-Pog', 'l1apog', '1.5 mm'],
    ['U1 to A-Pog', 'u1apog', '3.5 mm'], ['U1-APog', 'u1apog', '3.5 mm'],
    ['A-B plane', 'abPlane', '-5.0 °'], ['AB plane angle', 'abPlane', '-5.0 °'],
    ['Y-axis', 'yAxis', '60.0 °'], ['Y axis', 'yAxis', '60.0 °'],
    ['Occlusal plane to FH', 'occPlaneFh', '9.0 °'], ['Occ-FH', 'occPlaneFh', '9.0 °'], ['Cant of the occlusal plane', 'occPlaneFh', '9.0 °'],
    ['L1 to occlusal plane', 'l1Occ', '15.0 °'], ['L1-Occ', 'l1Occ', '15.0 °'],
    // Jarabak
    ['Saddle angle', 'saddle', '124.0 °'], ['N-S-Ar', 'saddle', '124.0 °'],
    ['Articular angle', 'articular', '144.0 °'], ['S-Ar-Go', 'articular', '144.0 °'],
    ['Gonial angle', 'gonial', '131.0 °'], ['Ar-Go-Me', 'gonial', '131.0 °'],
    ['Sum of angles', 'jarabakSum', '399.0 °'], ['Sum of the posterior angles', 'jarabakSum', '399.0 °'],
    ['Posterior face height', 'sGo', '80.0 mm'], ['S-Go', 'sGo', '80.0 mm'],
    ['Anterior face height', 'nMe', '124.0 mm'], ['N-Me', 'nMe', '124.0 mm'],
    ['S-Go/N-Me', 'jarabakRatio', '64.5 %'], ['Jarabak ratio', 'jarabakRatio', '64.5 %'], ['PFH/AFH', 'jarabakRatio', '64.5 %'],
  ] as [string, CephKey, string][])('%s -> %s', (label, key, value) => {
    expect(values(one(label, value))).toEqual({ [key]: Number.parseFloat(value) });
  });

  it('the angle and the distance of one name are told apart, also when they share a row', () => {
    expect(values(parseCeph('U1-NA 24.0 °   5.5 mm'))).toEqual({ u1na: 24, u1naMm: 5.5 });
    expect(values(parseCeph('L1-NB 27.0 °  3.0 mm'))).toEqual({ l1nb: 27, l1nbMm: 3 });
    // a distance with no "mm" next to it is not guessed for the second measurement
    expect(values(parseCeph('U1-NA 24.0 °   5.5'))).toEqual({ u1na: 24 });
  });

  it('the upper and lower gonial angles are not the gonial angle', () => {
    expect(values(parseCeph('Upper gonial angle 53.0 °\nLower gonial angle 73.0 °'))).toEqual({});
    expect(values(parseCeph('Gonial angle 129.0 °'))).toEqual({ gonial: 129 });
  });

  it('LAFH in per cent and in millimetres stay apart', () => {
    expect(values(parseCeph('LAFH (ANS-Me/N-Me %)  56.0'))).toEqual({ lafh: 56 });
    expect(values(parseCeph('LAFH (mm)  67.0'))).toEqual({ lafhMm: 67 });
  });

  it('a report of several analyses fills the right keys and nothing twice', () => {
    const p = parseCeph(`Cephalometric Analysis
Measurement    Norm    Value    Diff
STEINER
SNA            82.0    84.5     2.5
SNB            80.0    79.2    -0.8
ANB             2.0     5.3     3.3
SND            76.0    77.0     1.0
U1-NA (deg)    22.0    27.0     5.0
U1-NA (mm)      4.0     6.5     2.5
L1-NB (deg)    25.0    31.0     6.0
L1-NB (mm)      4.0     6.0     2.0
TWEED
FMA            25.0    31.0     6.0
FMIA           65.0    52.0   -13.0
IMPA           90.0    97.0     7.0
McNAMARA
A to N-Perp     1.1     3.0     1.9
Pog to N-Perp  -0.3    -4.5    -4.2
Co-A           99.8    93.0    -6.8
Co-Gn         134.3   121.0   -13.3
JARABAK
Saddle angle  123.0   125.0     2.0
Articular     143.0   147.0     4.0
Gonial        130.0   133.0     3.0
Sum of angles 396.0   405.0     9.0`);
    expect(values(p)).toEqual({
      sna: 84.5, snb: 79.2, anb: 5.3, snd: 77, u1na: 27, u1naMm: 6.5, l1nb: 31, l1nbMm: 6, fma: 31, fmia: 52, impa: 97,
      aNperp: 3, pogNperp: -4.5, coA: 93, coGn: 121, saddle: 125, articular: 147, gonial: 133, jarabakSum: 405,
    });
  });
});

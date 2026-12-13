import { describe, expect, it } from 'vitest';
import type { ClinicMeta } from './visit';
import { clinicLines, nameKey } from './ViewerParts';

const clinic = (over: Partial<ClinicMeta> = {}): ClinicMeta => ({ name: 'Noor Dental', logo: '', primary: '', accent: '', specialty: 'Orthodontics', specialtyAr: 'تقويم الأسنان', city: 'Cairo', pro: true, ask: false, ...over });

describe('the dentist is named once on the identity card', () => {
  it('two names that differ only by a title or punctuation are the same name', () => {
    expect(nameKey('Dr. Yousef Samy Abbas')).toBe(nameKey('Yousef  Samy  Abbas'));
    expect(nameKey('DR YOUSEF SAMY ABBAS')).toBe(nameKey('yousef samy abbas'));
    expect(nameKey('د. يوسف سامي عباس')).toBe(nameKey('يوسف سامي عباس'));
    expect(nameKey('الدكتورة منى حسن')).toBe(nameKey('منى حسن'));
    expect(nameKey('Noor Dental')).not.toBe(nameKey('Yousef Samy Abbas'));
    expect(nameKey('')).toBe('');
  });

  it('the first line is the dentist (else the clinic); the second never repeats it', () => {
    // a clinic with a name of its own keeps it, then the specialty and the city
    expect(clinicLines(clinic(), 'Dr. Sara Hassan', 'en')).toEqual({ title: 'Dr. Sara Hassan', specialty: 'Orthodontics', sub: 'Noor Dental · Orthodontics · Cairo' });
    // a clinic called what the dentist is called: only the specialty and the city
    expect(clinicLines(clinic({ name: 'Sara Hassan' }), 'Dr. Sara Hassan', 'en').sub).toBe('Orthodontics · Cairo');
    // no doctor on the page: the clinic is the title and is not written again
    expect(clinicLines(clinic(), undefined, 'en')).toEqual({ title: 'Noor Dental', specialty: 'Orthodontics', sub: 'Orthodontics · Cairo' });
    // the Arabic page: the dentist in Arabic, the clinic stored once in English: the English form of the dentist's name counts as the same
    expect(clinicLines(clinic({ name: 'Yousef Samy Abbas' }), 'د. يوسف سامي عباس', 'ar', ['Dr. Yousef Samy Abbas']).sub).toBe('تقويم الأسنان · Cairo');
    expect(clinicLines(clinic({ name: 'Yousef Samy Abbas' }), 'د. يوسف سامي عباس', 'ar').sub).toBe('Yousef Samy Abbas · تقويم الأسنان · Cairo');
    // an old Pro link (no specialty, no city) with the clinic called like the dentist: no second line at all
    expect(clinicLines(clinic({ name: 'Sara Hassan', specialty: '', specialtyAr: '', city: '' }), 'Dr. Sara Hassan', 'en').sub).toBe('');
  });
});

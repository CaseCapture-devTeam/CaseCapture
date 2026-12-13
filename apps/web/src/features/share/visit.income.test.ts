import { describe, expect, it } from 'vitest';
import { shareBeaconBodySchema } from '@casecapture/shared';
import { LIGHTBOX_PROBE, beaconBody, clinicFromHtml, clinicMetas, deviceKind, lightboxLabelFromMessage } from './visit';
import { shareUrlFor } from './store';

const page = (metas: string) => `<!doctype html><html><head><meta charset="utf-8">${metas}</head><body></body></html>`;
const LOGO = 'data:image/png;base64,iVBORw0KGgo=';

describe('the identity card tags of a Pro page', () => {
  it('round-trips the name, logo, colours, specialty (both languages), city, the Pro chip and the Ask flag, escaping what needs it', () => {
    const html = page(clinicMetas({ name: 'Noor "Dental" <&> Clinic', logo: LOGO, primary: '#0f5c4d', accent: '#f2c14e', specialty: 'Orthodontics', specialtyAr: 'تقويم الأسنان', city: 'Cairo', pro: true, ask: true }));
    expect(html).not.toContain('<&>');
    expect(clinicFromHtml(html)).toEqual({ name: 'Noor "Dental" <&> Clinic', logo: LOGO, primary: '#0f5c4d', accent: '#f2c14e', specialty: 'Orthodontics', specialtyAr: 'تقويم الأسنان', city: 'Cairo', pro: true, ask: true });
    expect(html).not.toContain('cc-whatsapp'); // a shared case goes from dentist to dentist: no booking number travels in it
  });
  it('a page with no clinic name has no bar; a logo that is not a small image, or a bad colour are dropped', () => {
    expect(clinicFromHtml(page(''))).toBeNull();
    expect(clinicFromHtml(page(clinicMetas({ logo: LOGO })))).toBeNull();
    const html = page(clinicMetas({ name: 'Clinic', logo: 'javascript:alert(1)', primary: 'red', accent: '#12' }));
    expect(clinicFromHtml(html)).toEqual({ name: 'Clinic', logo: '', primary: '', accent: '', specialty: '', specialtyAr: '', city: '', pro: false, ask: false });
    // a tag planted in the page body by somebody else is not read from far into the text
    expect(clinicFromHtml('x'.repeat(80_000) + '<meta name="cc-clinic" content="Evil">')).toBeNull();
  });
  it('a logo bigger than the limit is not written at all', () => {
    expect(clinicMetas({ name: 'C', logo: 'data:image/png;base64,' + 'A'.repeat(70_000) })).not.toContain('cc-logo');
  });
});

describe('the beacon of a Pro page', () => {
  it('carries the kind of screen and at most three picture group names, and still passes the server schema', () => {
    const b = beaconBody('visitor0000000001', 12, 80, undefined, { device: 'phone', zoomed: ['Frontal smile', '  ', 'x'.repeat(80), 'a', 'b'] });
    expect(b.device).toBe('phone');
    expect(b.zoomed).toHaveLength(3);
    expect(b.zoomed![1]!.length).toBe(40);
    expect(shareBeaconBodySchema.safeParse(b).success).toBe(true);
    expect(Object.keys(beaconBody('visitor0000000001', 1, 1)).sort()).toEqual(['scroll', 'seconds', 'visitor']);
  });
  it('tells a phone, a tablet and a computer from touch and width, and nothing from a missing report', () => {
    expect(deviceKind({ width: 390, touch: true })).toBe('phone');
    expect(deviceKind({ width: 820, touch: true })).toBe('tablet');
    expect(deviceKind({ width: 1440, touch: false })).toBe('pc');
    expect(deviceKind({ width: 0, touch: false })).toBeNull();
  });
  it('reads the picture group of a picture opened full screen from the frame message, trimmed, and nothing else', () => {
    expect(lightboxLabelFromMessage({ t: 'cc-lb', on: true, label: '  Frontal   smile ' })).toBe('Frontal smile');
    expect(lightboxLabelFromMessage({ t: 'cc-lb', on: false, label: 'x' })).toBeNull();
    expect(lightboxLabelFromMessage({ t: 'cc-lb', on: true })).toBeNull();
    expect(lightboxLabelFromMessage({ t: 'other', on: true, label: 'x' })).toBeNull();
    expect(lightboxLabelFromMessage(null)).toBeNull();
  });
  it('the probe in the page reads the label from the page\'s own list and runs as valid script', () => {
    expect(LIGHTBOX_PROBE).toContain('__lbList');
    expect(() => new Function(LIGHTBOX_PROBE)).not.toThrow();
    expect(LIGHTBOX_PROBE).toContain('replace(/\\s+/g'); // a real \s in the script, not a bare s
  });
});

describe('the address a card shows and copies', () => {
  const link = { shareId: 'AbCdEfGhIjKlMnOp', key: 'K'.repeat(43) };
  it('is /s/<id>#<key> for a plain link, /dr/<handle>/<name>#<key> for a named Pro link', () => {
    expect(shareUrlFor('https://x.test/', link, null)).toBe(`https://x.test/s/AbCdEfGhIjKlMnOp#${link.key}`);
    expect(shareUrlFor('https://x.test', link, { slug: 'class-ii', handle: 'yousef' })).toBe(`https://x.test/dr/yousef/class-ii#${link.key}`);
    expect(shareUrlFor('https://x.test', link, { slug: 'class-ii', handle: null })).toBe(`https://x.test/s/AbCdEfGhIjKlMnOp#${link.key}`);
  });
  it('has NO key part when the link asks for a password (the server says so, or this device remembers it while offline)', () => {
    expect(shareUrlFor('https://x.test', link, { slug: 'class-ii', handle: 'yousef', hasPassword: true })).toBe('https://x.test/dr/yousef/class-ii');
    expect(shareUrlFor('https://x.test', { ...link, pw: true }, null)).toBe('https://x.test/s/AbCdEfGhIjKlMnOp');
    expect(shareUrlFor('https://x.test', { ...link, pw: true }, { hasPassword: false })).toContain('#');
  });
});

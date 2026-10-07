import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { PatientStep } from './PatientStep';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

let root: Root | null = null;
let host: HTMLElement | null = null;
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 60))));
const field = () => document.getElementById('p-phone') as HTMLInputElement;
const phone = () => useEditor.getState().c!.patient.phone;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  useEditor.setState({ c: null, photos: [], past: [], future: [] });
  await i18n.changeLanguage('en');
});

async function show(over: Record<string, string> = {}) {
  const c = { ...blankCase(getSpecialty('endo')), id: 'c1' };
  Object.assign(c.patient, over);
  useEditor.setState({ c, photos: [], loading: false, missing: false, save: 'idle', past: [], future: [], flush: async () => undefined });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter>{<PatientStep />}</MemoryRouter>));
  await settle();
}
const type = async (value: string) => {
  const el = field();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const leave = async () => {
  await act(async () => void field().focus());
  await act(async () => void field().blur());
};

describe("the patient's WhatsApp number on the Patient step", () => {
  it('is an optional phone box with the label and the "stays on your device" hint, always left to right', async () => {
    await show();
    expect(field()).toBeTruthy();
    expect(field().getAttribute('inputmode')).toBe('tel');
    expect(field().getAttribute('dir')).toBe('ltr');
    expect(field().value).toBe('');
    expect(document.querySelector('label[for="p-phone"]')!.textContent).toBe("Patient's WhatsApp number (optional)".replace("'", '’'));
    expect(document.body.textContent).toContain('Stays on your device. Used only to open the chat with your patient.');
    expect(phone()).toBeUndefined();
  });

  it('keeps what is typed, and tidies a well-formed Egyptian number into +20… when the dentist leaves the box', async () => {
    await show();
    await type('0101 234 5678');
    expect(phone()).toBe('0101 234 5678');
    expect(field().value).toBe('0101 234 5678');
    await leave();
    expect(phone()).toBe('+201012345678');
    expect(field().value).toBe('+201012345678');
  });

  it('turns Arabic digits and 00 numbers into one clean form too', async () => {
    await show();
    await type('٠١٠١٢٣٤٥٦٧٨');
    await leave();
    expect(phone()).toBe('+201012345678');
    await type('0044 20 7946 0958');
    await leave();
    expect(phone()).toBe('+442079460958');
  });

  it('leaves a number that is not well-formed exactly as typed', async () => {
    await show();
    await type('12345');
    await leave();
    expect(phone()).toBe('12345');
  });

  it('emptying the box takes the field away (it is optional)', async () => {
    await show({ phone: '+201012345678' });
    expect(field().value).toBe('+201012345678');
    await type('');
    expect('phone' in useEditor.getState().c!.patient).toBe(false);
  });

  it('is in Arabic for an Arabic app, and the box stays left to right', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    try {
      await show();
      expect(document.querySelector('label[for="p-phone"]')!.textContent).toBe('رقم واتساب المريض (اختياري)');
      expect(document.body.textContent).toContain('يبقى على جهازك. يُستخدم فقط لفتح المحادثة مع مريضك.');
      expect(field().getAttribute('dir')).toBe('ltr');
    } finally {
      document.documentElement.dir = 'ltr';
    }
  });
});

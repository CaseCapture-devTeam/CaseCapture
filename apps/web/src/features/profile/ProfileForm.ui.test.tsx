import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import type { UserDto } from '@/features/auth/api';
import { ProfileFields } from './ProfileForm';
import { buildProfileInput, profileToForm, type ProfileForm } from './profileLogic';

let root: Root | null = null;
let host: HTMLElement | null = null;
let latest: ProfileForm | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  latest = null;
});

function Harness({ initial }: { initial: ProfileForm }) {
  const [form, setForm] = useState(initial);
  latest = form;
  return <ProfileFields form={form} onChange={(patch) => setForm((f) => ({ ...f, ...patch }))} />;
}

async function show(initial: ProfileForm) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<Harness initial={initial} />));
  return host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
}

describe('"Send me tips and offers by email" in the profile form', () => {
  it('is UNTICKED for a dentist with no answers yet (a new account), whether the form starts empty or from a new account\'s user', async () => {
    expect((await show(profileToForm(null))).checked).toBe(false);
    act(() => root?.unmount());
    host?.remove();
    const newAccount = { governorate: null, city: null, mainSpecialty: null, clinicType: null, marketingOptIn: false } as Pick<UserDto, 'governorate' | 'city' | 'mainSpecialty' | 'clinicType' | 'marketingOptIn'>;
    expect((await show(profileToForm(newAccount))).checked).toBe(false);
  });

  it('an old copy of the account remembered on the device (the field did not exist yet) also starts unticked', async () => {
    const old = { governorate: null, city: null, mainSpecialty: null, clinicType: null } as unknown as Pick<UserDto, 'governorate' | 'city' | 'mainSpecialty' | 'clinicType' | 'marketingOptIn'>;
    expect((await show(profileToForm(old))).checked).toBe(false);
  });

  it('shows the dentist\'s saved choice, and ticking it is what gets saved (nothing is saved ticked on its own)', async () => {
    expect(buildProfileInput(profileToForm(null)).marketingOptIn).toBe(false);
    const box = await show(profileToForm({ governorate: null, city: null, mainSpecialty: null, clinicType: null, marketingOptIn: true }));
    expect(box.checked).toBe(true);
    await act(async () => box.click());
    expect(latest!.marketingOptIn).toBe(false);
    await act(async () => box.click());
    expect(buildProfileInput(latest!).marketingOptIn).toBe(true);
  });

  it('says what it is in both languages', async () => {
    await show(profileToForm(null));
    expect(host!.textContent).toContain('Send me tips and offers by email');
    await act(async () => void i18n.changeLanguage('ar'));
    expect(host!.textContent).toContain('أرسلوا لي نصائح وعروضًا بالبريد الإلكتروني');
  });
});

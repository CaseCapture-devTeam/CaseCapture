import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty } from '@/app/stores';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { fixtureCase } from '@/features/export/preview/fixtures';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { ChatPreviewBlock } from './ChatPreviewBlock';

const sp = getSpecialty('ortho');
const cats = photoCategoriesFor(sp);
const mouth = cats.find((c) => c.kind === 'intra')!.id;
const face = cats.find((c) => c.kind === 'face')!.id;
const profile = cats.find((c) => c.kind === 'profile')!.id;
const opg = cats.find((c) => c.kind === 'opg')!.id;
const rec = (id: string, category: string, order: number) => ({ id, caseId: 'c', name: id, category, order, cover: false, w: 4, h: 3, blob: new Blob([id]), thumb: new Blob([id]), mime: 'image/jpeg', createdAt: 1 }) as PhotoRecord;

let root: Root | null = null;
let host: HTMLElement | null = null;
let c: CaseRecord;
const q = (sel: string) => document.body.querySelector<HTMLElement>(sel);
const all = (sel: string) => [...document.body.querySelectorAll<HTMLElement>(sel)];
const click = (el: Element | null | undefined) => act(async () => void (el as HTMLElement).click());
const settle = (ms = 200) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

interface Props {
  kind?: 'share' | 'patient';
  photos?: PhotoRecord[];
  showName?: boolean;
  pick?: string | null;
  consent?: boolean;
  onPick?: (id: string | null) => void;
  onConsent?: (v: boolean) => void;
  onSave?: () => void;
}
async function render(p: Props = {}) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <ChatPreviewBlock kind={p.kind ?? 'share'} c={c} sp={sp} photos={p.photos ?? []} showName={p.showName ?? false} pick={p.pick ?? null} consent={p.consent ?? false} onPick={p.onPick ?? (() => undefined)} onConsent={p.onConsent ?? (() => undefined)} onSave={p.onSave} idPrefix="t" />,
    ),
  );
  await settle();
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  const f = fixtureCase('ortho', { photoCount: 1 });
  c = { ...f.c, casetype: 'Non-extraction case', doctor: 'Yousef Samy Abbas', patient: { ...f.c.patient, name: 'Mona Hassan Ali' } };
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:thumb');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Chat preview', () => {
  it('shows the card the way a chat shows it: title, line of words, address, and the message that goes with the link', async () => {
    await render();
    expect(q('[data-testid="chat-preview-title"]')!.textContent).toBe('Orthodontics · Non-extraction case');
    expect(q('[data-testid="chat-preview-description"]')!.textContent).toBe('Dr. Yousef Samy Abbas shared a case with you on CaseCapture.');
    expect(q('[data-testid="chat-preview-card"]')!.textContent).toContain('casecapture.pro');
    expect(q('[data-testid="chat-preview-message"]')!.textContent).toContain('Dr. Yousef shared an Orthodontics case with you:');
    expect(q('[data-testid="chat-preview-explain"]')!.textContent).toBe('WhatsApp shows this card. The photo is readable by our server and WhatsApp until the link ends. The patient’s first name appears only if "Show the patient’s name and details" is on.');
  });

  it('the patient\'s name is in the card only when the switch is on, and only the first name', async () => {
    await render({ showName: false });
    expect(q('[data-testid="chat-preview-card"]')!.textContent).not.toContain('Mona');
    await act(async () => root!.unmount());
    host!.remove();
    document.body.innerHTML = '';
    await render({ showName: true });
    expect(q('[data-testid="chat-preview-title"]')!.textContent).toBe('Mona · Non-extraction case · Orthodontics');
    expect(document.body.textContent).not.toContain('Hassan');
  });

  it('offers the mouth photos and nothing else: no face, no profile, no X-ray; and "No photo"', async () => {
    await render({ photos: [rec('mouthA', mouth, 0), rec('faceA', face, 1), rec('profileA', profile, 2), rec('opgA', opg, 3), rec('mouthB', mouth, 4)] });
    expect(all('[data-testid="chat-preview-photo"]').map((e) => e.getAttribute('data-photo-id'))).toEqual(['mouthA', 'mouthB']);
    expect(q('[data-testid="chat-preview-none"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(document.body.textContent).toContain('Only photos of the teeth are offered here, never a face.');
    for (const b of [q('[data-testid="chat-preview-none"]'), ...all('[data-testid="chat-preview-photo"]')]) expect(b!.className).toContain('min-h-11'); // a tap target of 44 px
  });

  it('says so when the case has no mouth photo, and never offers a face instead', async () => {
    await render({ photos: [rec('faceA', face, 0)] });
    expect(all('[data-testid="chat-preview-photo"]')).toHaveLength(0);
    expect(document.body.textContent).toContain('This case has no mouth photos yet, so the card is branded.');
  });

  it('a picked photo asks for the patient\'s agreement; the tick and the picks are the dialog\'s to keep', async () => {
    const picks: (string | null)[] = [];
    const ticks: boolean[] = [];
    await render({ photos: [rec('mouthA', mouth, 0)], pick: null, onPick: (id) => picks.push(id), onConsent: (v) => ticks.push(v) });
    expect(q('[data-testid="chat-preview-consent"]')).toBeNull(); // nothing picked, nothing to agree to
    await click(q('[data-testid="chat-preview-photo"]'));
    expect(picks).toEqual(['mouthA']);
    await act(async () => root!.unmount());
    host!.remove();
    document.body.innerHTML = '';
    await render({ photos: [rec('mouthA', mouth, 0)], pick: 'mouthA', consent: false, onConsent: (v) => ticks.push(v) });
    expect(q('[data-testid="chat-preview-consent"]')).not.toBeNull();
    expect(document.body.textContent).toContain('The patient agreed to show this photo in the link preview');
    expect(document.body.textContent).toContain('Tick the box to use this photo. Until then the card has no photo.');
    expect((q('[data-testid="chat-preview-consent-check"]') as HTMLInputElement).checked).toBe(false);
    await click(q('[data-testid="chat-preview-consent-check"]'));
    expect(ticks).toEqual([true]);
  });

  it('a patient page card is in the case\'s language, right to left for Arabic, and explains its own switch', async () => {
    c = { ...c, doctor: 'يوسف سامي عباس', output: { ...c.output, lang: 'ar' } };
    await render({ kind: 'patient' });
    const card = q('[data-testid="chat-preview-card"]')!;
    expect(card.getAttribute('data-lang')).toBe('ar');
    expect(card.querySelector('figcaption')!.getAttribute('dir')).toBe('rtl');
    expect(q('[data-testid="chat-preview-title"]')!.textContent).toBe('رحلة علاجك · د. يوسف سامي عباس');
    expect(q('[data-testid="chat-preview-explain"]')!.textContent).toContain('Show the patient’s first name');
  });

  it('draws in Arabic UI too: the block\'s own words are translated', async () => {
    await i18n.changeLanguage('ar');
    await render();
    expect(document.body.textContent).toContain('معاينة الرابط في المحادثة');
    expect(document.body.textContent).toContain('بدون صورة');
    expect(document.body.textContent).toContain('لا توجد صور للفم');
  });

  it('shows the button that updates a link that exists only when the dialog gives one', async () => {
    const saved = vi.fn();
    await render({ onSave: saved });
    await click(q('[data-testid="chat-preview-save"]'));
    expect(saved).toHaveBeenCalledTimes(1);
    await act(async () => root!.unmount());
    host!.remove();
    document.body.innerHTML = '';
    await render();
    expect(q('[data-testid="chat-preview-save"]')).toBeNull();
  });

  it('a place that cannot draw says so in plain words and the rest still works', async () => {
    await render();
    // (no canvas in this test environment)
    expect(q('[data-testid="chat-preview-failed"]')!.textContent).toContain('The card could not be drawn here');
    expect(q('[data-testid="chat-preview-title"]')).not.toBeNull();
  });
});

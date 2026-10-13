import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { useContent } from '@/features/content/store';
import { useSpecialties } from '@/app/stores';
import { ConfirmHost, ToastHost } from '@/ui/overlays';
import { closeUserDb, deleteUserDb, kvGet, openUserDb } from '@/storage/db';
import { MINE_AUTOSAVE_MS, useToothOptions } from '@/features/specialties/widgets/teeth/mine.store';
import { effectiveToothTree } from '@/features/specialties/widgets/teeth/options.store';
import { MY_TOOTH_OPTIONS_KEY, addOwn, changeOwn, emptyMyToothOptions, retireOwn, type MyToothOptions } from '@/features/specialties/widgets/toothOptionsConfig';
import { setLibraryChangeHandler, type LibraryChangeKind } from '@/features/library/changes';
import { useTemplateSession } from './session';
import TemplatesPage from './TemplatesPage';
import { TEMPLATES_ROUTE } from './links';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackToothOptionOwn: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

/**
 * My templates > Tooth chart, driven like a dentist would: standard options are read-only with a Hide switch, own options can be added
 * at the root or under a built-in option, are saved by themselves, are retired (never deleted), and the first-shown list of the specialty
 * can be reordered and reset. In English and Arabic.
 */

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;
const changes: LibraryChangeKind[] = [];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
  Element.prototype.scrollIntoView = vi.fn();
});
beforeEach(async () => {
  userId = `tpl-tooth-ui-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  useContent.setState({ doc: null, ready: true });
  useSpecialties.setState({ custom: [] });
  useToothOptions.getState().clear();
  changes.length = 0;
  setLibraryChangeHandler((k) => changes.push(k));
  useSession.setState({ licence: { features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates: true } } as unknown as LicenceClaims, online: true });
  useAppConfig.setState({ config: { globalFeatures: DEFAULT_GLOBAL_FEATURES } as never });
});
afterEach(async () => {
  setLibraryChangeHandler(null);
  await useToothOptions.getState().flush();
  await useTemplateSession.getState().close();
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  useToothOptions.getState().clear();
  closeUserDb();
  await deleteUserDb(userId);
  await i18n.changeLanguage('en');
});

async function open(id = 'ortho') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[`${TEMPLATES_ROUTE}?specialty=${id}&tab=toothChart`]}>
        <Routes>
          <Route path={TEMPLATES_ROUTE} element={<TemplatesPage />} />
        </Routes>
        <ConfirmHost />
        <ToastHost />
      </MemoryRouter>,
    ),
  );
  await vi.waitFor(() => expect(useTemplateSession.getState().status).toBe('ready'));
  await vi.waitFor(() => expect(host!.querySelector('[data-tab="toothChart"] [data-node-id]')).toBeTruthy());
}
const text = () => host!.textContent ?? '';
const button = (re: RegExp, within: ParentNode = document.body) => [...within.querySelectorAll('button,[role="tab"],[role="radio"]')].find((b) => re.test((b.textContent ?? '').trim()) || re.test(b.getAttribute('aria-label') ?? '')) as HTMLElement | undefined;
const click = (el: Element | undefined | null) => {
  expect(el).toBeTruthy();
  return act(async () => void (el as HTMLElement).click());
};
const node = (id: string) => host!.querySelector<HTMLElement>(`[data-node-id="${id}"]`)!;
function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  return act(async () => {
    input.focus();
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const sleep = (ms: number) => act(async () => new Promise((r) => setTimeout(r, ms)));
const saved = async () => kvGet<MyToothOptions>(MY_TOOTH_OPTIONS_KEY, emptyMyToothOptions());
const mine = () => useToothOptions.getState().mine;
const status = () => host!.querySelector('[data-save]')!.getAttribute('data-save');

describe('the Tooth chart tab of My templates', () => {
  it('is a tab of the editor, says it is shared by all specialties and saves by itself, and lists the standard options read-only', async () => {
    await open();
    expect(button(/^Tooth chart$/)).toBeTruthy();
    expect(text()).toContain('Shared by all your specialties.');
    expect(text()).toContain('This tab saves by itself');
    expect(node('caries')).toBeTruthy();
    expect(node('caries.initial')).toBeTruthy();
    // a standard option has no edit button and no remove, but a Hide switch and "add a sub-option"
    expect(button(/^Edit Caries$/)).toBeUndefined();
    expect(node('caries').querySelector('[role="switch"]')).toBeTruthy();
    expect(button(/Add a sub-option to Caries/)).toBeTruthy();
    expect(button(/Remove Caries/)).toBeUndefined();
    await click(button(/^Planned treatment$/));
    expect(node('extraction.surgical.cyst')).toBeTruthy();
    // nothing saved, nothing sent, until the dentist changes something
    await sleep(MINE_AUTOSAVE_MS + 100);
    expect(await saved()).toEqual(emptyMyToothOptions());
    expect(changes).toEqual([]);
  });

  it('adds an own option at the root: named once, saved by itself, shown as saved, and sent to the library', async () => {
    await open();
    await click(button(/^Add option$/));
    const id = mine().findings.at(-1)!.id;
    expect(/^u_[0-9a-z]{8}$/.test(id)).toBe(true);
    // the new card is open, with ONE name box and an optional Arabic one
    const inputs = [...node(id).querySelectorAll<HTMLInputElement>('input')];
    expect(inputs.length).toBeGreaterThanOrEqual(2);
    // until it has a name it is not saved, and the tab says why
    await sleep(MINE_AUTOSAVE_MS + 150);
    expect(status()).toBe('invalid');
    expect(text()).toContain('Not saved yet');
    expect(await saved()).toEqual(emptyMyToothOptions());
    await type(inputs[0]!, 'Erosion');
    expect(mine().findings.at(-1)!.label).toEqual({ en: 'Erosion', ar: 'Erosion' }); // typed once, stored for both languages
    await sleep(MINE_AUTOSAVE_MS + 250);
    expect(status()).toBe('saved');
    expect(text()).toContain('Saved on this device');
    expect((await saved()).findings.map((o) => o.label.en)).toEqual(['Erosion']);
    expect(changes).toEqual(['toothOptions']);
    // the charts now offer it
    expect(effectiveToothTree().findings.some((o) => o.id === id)).toBe(true);
  });

  it('an Arabic name is stored beside the typed one when the dentist fills the optional box', async () => {
    await open();
    await click(button(/^Add option$/));
    const id = mine().findings.at(-1)!.id;
    const [name, arabic] = [...node(id).querySelectorAll<HTMLInputElement>('input')];
    await type(name!, 'Erosion');
    await type(arabic!, 'تآكل');
    expect(mine().findings.at(-1)!.label).toEqual({ en: 'Erosion', ar: 'تآكل' });
    await type(name!, 'Erosion 2');
    expect(mine().findings.at(-1)!.label).toEqual({ en: 'Erosion 2', ar: 'تآكل' });
    await type(arabic!, '');
    expect(mine().findings.at(-1)!.label).toEqual({ en: 'Erosion 2', ar: 'Erosion 2' });
  });

  it('adds an own sub-option under a built-in option (its id is the built-in id + a new word), with a mark of its own', async () => {
    await open();
    await click(button(/^Planned treatment$/));
    await click(button(/Add a sub-option to Crown/));
    const own = mine().plan.at(-1)!;
    expect(own.id).toMatch(/^crown\.u_[0-9a-z]{8}$/);
    await type([...node(own.id).querySelectorAll<HTMLInputElement>('input')][0]!, 'Gold crown');
    await click(node(own.id).querySelector('[data-shape="star"]') ?? (await (async () => { await click(node(own.id).querySelector('[aria-label="Choose a shape"]')); return node(own.id).querySelector('[data-shape="star"]'); })()));
    await click(node(own.id).querySelector('[data-color="amber"]'));
    expect(mine().plan.at(-1)!.mark).toEqual({ shape: 'star', color: 'amber' });
    await sleep(MINE_AUTOSAVE_MS + 250);
    expect((await saved()).plan.at(-1)).toMatchObject({ id: own.id, label: { en: 'Gold crown', ar: 'Gold crown' }, mark: { shape: 'star', color: 'amber' } });
    const crown = effectiveToothTree().plan.find((o) => o.id === 'crown')!;
    expect(crown.children!.some((c) => c.id === own.id)).toBe(true);
  });

  it('hides a built-in option with the switch, and shows it again', async () => {
    await open();
    const sw = node('caries').querySelector<HTMLElement>('[role="switch"]')!;
    expect(sw.getAttribute('aria-checked')).toBe('false');
    await click(sw);
    expect(mine().hidden).toEqual(['findings:caries']);
    expect(effectiveToothTree().findings.find((o) => o.id === 'caries')!.retired).toBe(true);
    expect(node('caries').textContent).toContain('Hidden');
    // the other chart is untouched
    expect(effectiveToothTree().plan.some((o) => o.retired && o.id === 'caries')).toBe(false);
    await click(node('caries').querySelector('[role="switch"]'));
    expect(mine().hidden).toEqual([]);
    await sleep(MINE_AUTOSAVE_MS + 250);
    expect(status()).toBe('saved');
    expect(changes.length).toBeGreaterThan(0);
  });

  it('retires an own option instead of deleting it: its id and name stay, it comes back with one tap', async () => {
    await open();
    let m = emptyMyToothOptions();
    m = changeOwn(addOwn(m, 'findings', 'u_erosion1', 1_790_000_000_000), 'findings', 'u_erosion1', { label: { en: 'Erosion', ar: 'تآكل' } }, 1_790_000_000_001);
    await act(async () => useToothOptions.setState({ mine: m }));
    await click(button(/Retire Erosion/));
    expect(mine().findings[0]).toMatchObject({ id: 'u_erosion1', retired: true, label: { en: 'Erosion' } });
    expect(effectiveToothTree().findings.find((o) => o.id === 'u_erosion1')).toMatchObject({ retired: true, label: { en: 'Erosion', ar: 'تآكل' } });
    expect(button(/Remove Erosion|Delete Erosion/)).toBeUndefined();
    await click(button(/Bring Erosion back/));
    expect(mine().findings[0]!.retired).toBeUndefined();
    expect(retireOwn(mine(), 'findings', 'u_erosion1', true, 1_790_000_000_100).findings).toHaveLength(1);
  });

  it('allows 40 own options per chart, then says so and stops adding', async () => {
    await open();
    let m = emptyMyToothOptions();
    for (let i = 0; i < 40; i++) {
      const id = `u_${String(i).padStart(8, '0')}`;
      m = changeOwn(addOwn(m, 'findings', id, 1_790_000_000_000 + i * 2), 'findings', id, { label: { en: `Own ${i}`, ar: `Own ${i}` } }, 1_790_000_000_001 + i * 2);
    }
    await act(async () => useToothOptions.setState({ mine: m }));
    expect((button(/^Add option$/) as HTMLButtonElement).disabled).toBe(true);
    expect(text()).toContain('40 own options');
    expect(text()).toContain('40 of 40');
    // the other chart still has room
    await click(button(/^Planned treatment$/));
    expect((button(/^Add option$/) as HTMLButtonElement).disabled).toBe(false);
  }, 30_000);

  it('reorders what this specialty shows first, and resets it to standard', async () => {
    await open('ortho');
    await click(button(/^Planned treatment$/));
    expect(text()).toContain('First shown in');
    const items = () => [...host!.querySelectorAll('[data-first]')].map((e) => e.getAttribute('data-first'));
    expect(items()).toEqual(['extraction', 'orthoMove', 'restoration', 'observe', 'exposure', 'splint']);
    await click(button(/Show Orthodontic movement earlier/));
    expect(items()).toEqual(['orthoMove', 'extraction', 'restoration', 'observe', 'exposure', 'splint']);
    expect(mine().firstBySpecialty.ortho!.plan).toEqual(['orthoMove', 'extraction', 'restoration', 'observe', 'exposure', 'splint']);
    expect(effectiveToothTree('ortho').firstBySpecialty.ortho!.plan![0]).toBe('orthoMove');
    expect(effectiveToothTree('endo').firstBySpecialty.endo!.plan).toEqual(['rct', 'retreatment', 'postCore', 'crown', 'onlay', 'restoration', 'extraction', 'rootResection']); // other specialties unchanged
    await click(button(/Reset to standard/));
    expect(items()).toEqual(['extraction', 'orthoMove', 'restoration', 'observe', 'exposure', 'splint']);
    expect(mine().firstBySpecialty).toEqual({});
  });

  it('resets everything after a confirmation, and the reset is saved as the newest change', async () => {
    await open();
    await click(node('caries').querySelector('[role="switch"]'));
    await sleep(MINE_AUTOSAVE_MS + 250);
    const before = (await saved()).updatedAt;
    await click(button(/^Reset all my tooth options$/));
    await click(button(/^Reset$/));
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    const after = await saved();
    expect(after).toMatchObject({ findings: [], plan: [], hidden: [], firstBySpecialty: {} });
    expect(after.updatedAt).toBeGreaterThan(before);
    expect(effectiveToothTree().findings.find((o) => o.id === 'caries')!.retired).toBeUndefined();
  });

  it('leaves nothing unsaved behind when the tab closes', async () => {
    await open();
    await click(node('caries').querySelector('[role="switch"]'));
    await click(button(/^Problem list$/)); // another tab: this one closes
    await act(async () => new Promise((r) => setTimeout(r, 80)));
    expect((await saved()).hidden).toEqual(['findings:caries']);
  });

  it('works in Arabic: right-to-left, translated names and controls', async () => {
    await i18n.changeLanguage('ar');
    await open();
    expect(text()).toContain('مشترك بين كل تخصصاتك.');
    await click(button(/^إضافة خيار$/));
    const id = mine().findings.at(-1)!.id;
    const inputs = [...node(id).querySelectorAll<HTMLInputElement>('input')];
    expect(inputs[1]!.getAttribute('dir')).toBe('rtl');
    await type(inputs[0]!, 'تآكل');
    await sleep(MINE_AUTOSAVE_MS + 250);
    expect((await saved()).findings[0]!.label).toEqual({ en: 'تآكل', ar: 'تآكل' });
    expect(text()).toContain('تم الحفظ على هذا الجهاز');
  });
});

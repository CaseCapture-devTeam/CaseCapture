// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CURRENT_ORDER_REV, defaultContentDoc, KNOWN_WIDGET_IDS, ORIGINAL_WIDGET_IDS, seenWholeCatalogue, type ContentDoc, type ContentDraftResponse } from '@casecapture/shared';
import { listedNewTools } from './NewToolsNotice';
import { AUTOSAVE_MS, createEditorStore, deriveSaveState, isUnsaved, selectSaveState, type EditorDeps } from './editorStore';

const response = (doc: ContentDoc, over: Partial<ContentDraftResponse> = {}): ContentDraftResponse => ({
  doc,
  source: 'published',
  publishedVersion: 3,
  dirty: false,
  updatedAt: null,
  updatedBy: null,
  ...over,
});

function setup() {
  const base = defaultContentDoc();
  const api = {
    draft: vi.fn(async () => response(base)),
    saveDraft: vi.fn(async (doc: ContentDoc) => response(doc, { source: 'draft', dirty: true })),
    discardDraft: vi.fn(async () => response(base)),
    import: vi.fn(async (doc: unknown) => response(doc as ContentDoc, { source: 'draft', dirty: true })),
    version: vi.fn(async () => ({ doc: base })),
  };
  const store = createEditorStore({ api, delay: AUTOSAVE_MS, now: () => 1000 } as unknown as EditorDeps);
  return { api, store, base };
}

const rename = (name: string) => (d: ContentDoc): ContentDoc => ({
  ...d,
  specialties: { ...d.specialties, items: { ...d.specialties.items, ortho: { ...d.specialties.items.ortho!, name: { en: name, ar: 'تقويم' } } } },
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('deriveSaveState', () => {
  it('reads the words the header shows', () => {
    expect(deriveSaveState({ unsaved: false, saving: false, failed: false, problems: 0 })).toBe('saved');
    expect(deriveSaveState({ unsaved: true, saving: false, failed: false, problems: 0 })).toBe('unsaved');
    expect(deriveSaveState({ unsaved: true, saving: true, failed: false, problems: 0 })).toBe('saving');
    expect(deriveSaveState({ unsaved: true, saving: false, failed: true, problems: 0 })).toBe('error');
    expect(deriveSaveState({ unsaved: true, saving: false, failed: false, problems: 2 })).toBe('invalid');
    expect(deriveSaveState({ unsaved: true, saving: false, failed: true, problems: 2 })).toBe('invalid');
  });
});

describe('editor store: loading', () => {
  it('loads the draft once', async () => {
    const { api, store } = setup();
    await store.getState().load();
    await store.getState().load();
    expect(api.draft).toHaveBeenCalledTimes(1);
    expect(store.getState().status).toBe('ready');
    expect(store.getState().doc).not.toBeNull();
  });
  it('keeps the error so the screen can offer a retry', async () => {
    const { api, store } = setup();
    api.draft.mockRejectedValueOnce(new Error('offline'));
    await store.getState().load();
    expect(store.getState().status).toBe('error');
    await store.getState().load();
    expect(store.getState().status).toBe('ready');
  });
  it('never replaces edits that are not saved yet', async () => {
    const { api, store } = setup();
    await store.getState().load();
    store.getState().edit(rename('Ortho X'));
    await store.getState().load(true);
    expect(api.draft).toHaveBeenCalledTimes(1);
    expect(store.getState().doc!.specialties.items.ortho!.name.en).toBe('Ortho X');
  });
});

/** A document published before the new tools: built-in specialties list only the original twelve, no record of seen tools. */
const oldPublished = (): ContentDoc => {
  const d = defaultContentDoc();
  for (const sp of Object.values(d.specialties.items)) sp.widgets = sp.widgets.filter((w) => (ORIGINAL_WIDGET_IDS as readonly string[]).includes(w));
  return d;
};

describe('editor store: new tools since the last publish', () => {
  it('switches the new default tools on in the working copy, remembers which, and saves it as the draft', async () => {
    const { api, store } = setup();
    api.draft.mockResolvedValue(response(oldPublished()));
    await store.getState().load();
    const s = store.getState();
    expect(Object.keys(s.newTools).length).toBeGreaterThan(0);
    for (const [id, tools] of Object.entries(s.newTools)) for (const t of tools) expect(s.doc!.specialties.items[id]!.widgets).toContain(t);
    expect(seenWholeCatalogue(s.doc!)).toBe(true);
    expect(isUnsaved(s)).toBe(true);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS + 50);
    expect(api.saveDraft).toHaveBeenCalledTimes(1);
    expect(api.saveDraft.mock.calls[0]![0].seenWidgets).toHaveLength(KNOWN_WIDGET_IDS.length);
  });

  it('shows nothing and saves nothing when there is nothing new', async () => {
    const { api, store } = setup();
    await store.getState().load();
    expect(store.getState().newTools).toEqual({});
    expect(isUnsaved(store.getState())).toBe(false);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS * 2);
    expect(api.saveDraft).not.toHaveBeenCalled();
  });

  it('a tool the owner removes is no longer listed, and is not added again by the saved draft', async () => {
    const { api, store } = setup();
    api.draft.mockResolvedValue(response(oldPublished()));
    await store.getState().load();
    const [id, tools] = Object.entries(store.getState().newTools)[0]!;
    store.getState().editSpecialty(id, (sp) => ({ ...sp, widgets: sp.widgets.filter((w) => w !== tools[0]) }));
    const rows = listedNewTools(store.getState().newTools, store.getState().doc);
    expect(rows.find((r) => r.id === id)?.tools ?? []).not.toContain(tools[0]);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS + 50);
    // the server hands the saved draft back on the next load: nothing is added again
    const saved = api.saveDraft.mock.calls.at(-1)![0];
    api.draft.mockResolvedValue(response(saved, { source: 'draft', dirty: true }));
    await store.getState().load(true);
    expect(store.getState().newTools).toEqual({});
    expect(store.getState().doc!.specialties.items[id]!.widgets).not.toContain(tools[0]);
  });
});

describe('editor store: the default order of tools', () => {
  const oldOrder = ['teeth', 'orthoAnalysis', 'ceph', 'caseComplexity', 'teethPlan'];

  it('swaps the cephalogram and the analysis of a document still in the old order, stamps it, and saves it as the draft', async () => {
    const { api, store } = setup();
    const doc = defaultContentDoc();
    doc.specialties.items.ortho!.widgets = [...oldOrder];
    api.draft.mockResolvedValue(response({ ...doc, seenWidgets: [...KNOWN_WIDGET_IDS] }));
    await store.getState().load();
    const s = store.getState();
    expect(s.doc!.specialties.items.ortho!.widgets).toEqual(['teeth', 'ceph', 'orthoAnalysis', 'caseComplexity', 'teethPlan']);
    expect(s.doc!.orderRev).toBe(CURRENT_ORDER_REV);
    expect(isUnsaved(s)).toBe(true);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS + 50);
    expect(api.saveDraft.mock.calls[0]![0].orderRev).toBe(CURRENT_ORDER_REV);
  });

  it('a document already stamped keeps the owner’s order, and nothing is saved', async () => {
    const { api, store } = setup();
    const doc = { ...defaultContentDoc(), orderRev: CURRENT_ORDER_REV };
    doc.specialties.items.ortho!.widgets = [...oldOrder];
    api.draft.mockResolvedValue(response(doc));
    await store.getState().load();
    expect(store.getState().doc!.specialties.items.ortho!.widgets).toEqual(oldOrder);
    expect(isUnsaved(store.getState())).toBe(false);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS * 2);
    expect(api.saveDraft).not.toHaveBeenCalled();
  });

  it('stamps an unstamped document in the working copy without calling it an edit; the stamp goes with the next real edit', async () => {
    const { api, store } = setup();
    await store.getState().load();
    expect(store.getState().doc!.orderRev).toBe(CURRENT_ORDER_REV);
    expect(isUnsaved(store.getState())).toBe(false);
    store.getState().editSpecialty('ortho', (sp) => ({ ...sp, widgets: ['teeth', 'orthoAnalysis', 'ceph'] })); // the owner's own order
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS + 50);
    expect(api.saveDraft.mock.calls.at(-1)![0].orderRev).toBe(CURRENT_ORDER_REV);
  });
});

describe('editor store: autosave', () => {
  it('waits for a pause, then saves once with the latest edit', async () => {
    const { api, store } = setup();
    await store.getState().load();
    store.getState().edit(rename('A'));
    vi.advanceTimersByTime(AUTOSAVE_MS - 100);
    store.getState().edit(rename('AB'));
    vi.advanceTimersByTime(AUTOSAVE_MS - 100);
    expect(api.saveDraft).not.toHaveBeenCalled(); // each edit restarted the wait
    await vi.advanceTimersByTimeAsync(200);
    expect(api.saveDraft).toHaveBeenCalledTimes(1);
    expect(api.saveDraft.mock.calls[0]![0].specialties.items.ortho!.name.en).toBe('AB');
    expect(isUnsaved(store.getState())).toBe(false);
    expect(store.getState().meta).toMatchObject({ source: 'draft', dirty: true });
    expect(selectSaveState(store.getState())).toBe('saved');
  });

  it('does not save while the draft breaks a rule, and keeps the edits', async () => {
    const { api, store } = setup();
    await store.getState().load();
    store.getState().edit(rename('')); // an empty name is not allowed
    expect(store.getState().issues.length).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS * 3);
    expect(api.saveDraft).not.toHaveBeenCalled();
    expect(selectSaveState(store.getState())).toBe('invalid');
    expect(store.getState().doc!.specialties.items.ortho!.name.en).toBe('');
    expect(await store.getState().flush()).toBe(false);
    expect(api.saveDraft).not.toHaveBeenCalled();
  });

  it('saves again once the problem is fixed', async () => {
    const { api, store } = setup();
    await store.getState().load();
    store.getState().edit(rename(''));
    store.getState().edit(rename('Fixed'));
    expect(store.getState().issues).toEqual([]);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS + 10);
    expect(api.saveDraft).toHaveBeenCalledTimes(1);
  });

  it('a failed save keeps the edits, shows an error, and a retry saves', async () => {
    const { api, store } = setup();
    await store.getState().load();
    api.saveDraft.mockRejectedValueOnce(new Error('offline'));
    store.getState().edit(rename('Keep me'));
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS + 10);
    expect(selectSaveState(store.getState())).toBe('error');
    expect(store.getState().doc!.specialties.items.ortho!.name.en).toBe('Keep me');
    expect(await store.getState().flush()).toBe(true);
    expect(selectSaveState(store.getState())).toBe('saved');
    expect(api.saveDraft).toHaveBeenCalledTimes(2);
  });

  it('edits made while a save is on its way are saved right after', async () => {
    const { api, store } = setup();
    await store.getState().load();
    let release: () => void = () => undefined;
    api.saveDraft.mockImplementationOnce(
      (doc: ContentDoc) => new Promise<ContentDraftResponse>((resolve) => (release = () => resolve(response(doc, { source: 'draft', dirty: true })))),
    );
    store.getState().edit(rename('One'));
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS + 10);
    expect(store.getState().saving).toBe(true);
    store.getState().edit(rename('Two'));
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(isUnsaved(store.getState())).toBe(true); // "Two" is not on the server yet
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS + 10);
    expect(api.saveDraft).toHaveBeenCalledTimes(2);
    expect(api.saveDraft.mock.calls[1]![0].specialties.items.ortho!.name.en).toBe('Two');
    expect(isUnsaved(store.getState())).toBe(false);
  });

  it('flush() saves right away without waiting for the pause', async () => {
    const { api, store } = setup();
    await store.getState().load();
    store.getState().edit(rename('Now'));
    expect(await store.getState().flush()).toBe(true);
    expect(api.saveDraft).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS * 2);
    expect(api.saveDraft).toHaveBeenCalledTimes(1); // the waiting timer was cancelled
  });

  it('an edit that changes nothing is not an edit', async () => {
    const { store } = setup();
    await store.getState().load();
    store.getState().edit((d) => d);
    expect(isUnsaved(store.getState())).toBe(false);
  });
});

describe('editor store: discard, import, published copy', () => {
  it('discarding takes the server copy and clears the unsaved state', async () => {
    const { api, store } = setup();
    await store.getState().load();
    store.getState().edit(rename(''));
    await store.getState().discardDraft();
    expect(api.discardDraft).toHaveBeenCalled();
    expect(isUnsaved(store.getState())).toBe(false);
    expect(store.getState().issues).toEqual([]);
    expect(store.getState().doc!.specialties.items.ortho!.name.en).not.toBe('');
  });
  it('importing replaces the working copy with what the server kept', async () => {
    const { store } = setup();
    await store.getState().load();
    await store.getState().importDoc(rename('Imported')(defaultContentDoc()));
    expect(store.getState().doc!.specialties.items.ortho!.name.en).toBe('Imported');
    expect(store.getState().meta?.source).toBe('draft');
  });
  it('remembers a published version after the first download', async () => {
    const { api, store } = setup();
    await store.getState().load();
    await store.getState().loadPublished();
    await store.getState().loadPublished();
    expect(api.version).toHaveBeenCalledTimes(1);
    expect(api.version).toHaveBeenCalledWith(3);
  });
  it('version 0 is the built-in content and needs no download', async () => {
    const { api, store } = setup();
    api.draft.mockResolvedValueOnce(response(defaultContentDoc(), { publishedVersion: 0, source: 'builtin' }));
    await store.getState().load();
    const doc = await store.getState().loadPublished();
    expect(doc.version).toBe(0);
    expect(api.version).not.toHaveBeenCalled();
  });
});

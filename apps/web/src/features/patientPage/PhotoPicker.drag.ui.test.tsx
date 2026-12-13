import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import type { PhotoRecord } from '@/domain/types';
import { flushFrame, installFrames, removeFrames } from '@/test/frames';
import { PhotoPicker } from './PhotoPicker';

vi.mock('@/features/photos/thumbUrl', () => ({ thumbUrl: (p: { id: string }) => `blob:${p.id}` }));

/** The patient page's photo grid: hold a numbered tile and drag it to another place; the unticked tiles sit after the ticked ones and cannot be dragged. */

const pic = (size: number) => ({ size, type: 'image/jpeg' }) as unknown as Blob;
const photo = (n: number): PhotoRecord => ({
  id: `p${n}`, caseId: 'c1', name: `photo${n}.jpg`, category: 'x', order: n, cover: false, w: 4, h: 3,
  blob: pic(100 + n), thumb: pic(10 + n), mime: 'image/jpeg', createdAt: 1, updatedAt: 1,
});
const PHOTOS = [0, 1, 2, 3, 4].map(photo);

let root: Root | null = null;
let host: HTMLElement | null = null;
let ids: string[] = [];
const origLi = HTMLLIElement.prototype.getBoundingClientRect;
const origUl = HTMLUListElement.prototype.getBoundingClientRect;

/** Tiles in a grid of three per row (100 wide, 120 high, 8px gaps). */
function layout() {
  const box = (left: number, top: number, w: number, h: number) => ({ left, right: left + w, top, bottom: top + h, width: w, height: h, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
  HTMLUListElement.prototype.getBoundingClientRect = function (this: HTMLUListElement) {
    return this.className.includes('grid-cols') ? box(0, 0, 316, 260) : origUl.call(this);
  };
  HTMLLIElement.prototype.getBoundingClientRect = function (this: HTMLLIElement) {
    if (this.parentElement?.className.includes('grid-cols')) {
      const n = [...this.parentElement.children].indexOf(this);
      return box((n % 3) * 108, Math.floor(n / 3) * 128, 100, 120);
    }
    return origLi.call(this);
  };
}

function Harness({ start }: { start: string[] }) {
  const [list, setList] = useState(start);
  ids = list;
  return <PhotoPicker photos={PHOTOS} ids={list} labels={new Map()} faceIds={new Set()} onChange={setList} />;
}
const mount = (start: string[]) => act(() => root!.render(<Harness start={start} />));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  layout();
  installFrames();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  removeFrames();
  HTMLUListElement.prototype.getBoundingClientRect = origUl;
  HTMLLIElement.prototype.getBoundingClientRect = origLi;
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

const tile = (n: number) => document.body.querySelector<HTMLElement>(`button[data-photo-id="p${n}"]`)!;
const shown = () => [...document.body.querySelectorAll<HTMLElement>('button[data-photo-id]')].map((b) => b.dataset.photoId);
const ptr = (target: EventTarget, type: string, x: number, y: number) =>
  act(() => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: 'mouse' } });
    target.dispatchEvent(e);
    if (type === 'pointermove') flushFrame();
  });

describe('the patient page photo grid: dragging', () => {
  it('drags the first photo to the end of the row; the new order is what onChange gets', () => {
    mount(['p0', 'p1', 'p2', 'p3', 'p4']);
    ptr(tile(0), 'pointerdown', 50, 50);
    ptr(window, 'pointermove', 60, 50); // past a few px: picked up
    expect(document.body.querySelector('body > div.fixed')).not.toBeNull();
    ptr(window, 'pointermove', 270, 60); // over the third tile of the row
    ptr(window, 'pointerup', 270, 60);
    expect(ids).toEqual(['p1', 'p2', 'p0', 'p3', 'p4']);
    expect(shown()).toEqual(['p1', 'p2', 'p0', 'p3', 'p4']);
  });

  it('a plain click still ticks or unticks and starts no drag', () => {
    mount(['p0', 'p1', 'p2']);
    ptr(tile(1), 'pointerdown', 150, 50);
    ptr(tile(1), 'pointerup', 150, 50);
    act(() => tile(1).click());
    expect(ids).toEqual(['p0', 'p2']);
    expect(tile(1).getAttribute('aria-pressed')).toBe('false');
    // the unticked photo is now after the ticked ones
    expect(shown()).toEqual(['p0', 'p2', 'p1', 'p3', 'p4']);
  });

  it('an unticked photo cannot be dragged', () => {
    mount(['p0', 'p1']);
    ptr(tile(3), 'pointerdown', 50, 130);
    ptr(window, 'pointermove', 60, 130);
    expect(document.body.querySelector('body > div.fixed')).toBeNull();
    ptr(window, 'pointerup', 60, 130);
    expect(ids).toEqual(['p0', 'p1']);
  });
});

import { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { moveItem } from '../../src/ui/chipReorder';
import { useReorderGesture } from '../../src/ui/useReorderGesture';

/**
 * A bare list for the touch-drag browser test: the same gesture hook and the same touch styles the app's lists use, nothing else.
 * `?dir=rtl` mirrors it; `?where=sheet` puts it in a fixed, scrolling bottom sheet; `?layout=chips` makes it a wrapped row of chips; `?css=none` leaves the row's touch styles off (to see what they prevent).
 */
declare global {
  interface Window {
    __log: string[];
    __order: () => string[];
  }
}
window.__log = [];
const q = new URLSearchParams(location.search);
const chips = q.get('layout') === 'chips';
const log = (s: string) => window.__log.push(s);
for (const t of ['pointerdown', 'pointercancel', 'pointerup', 'lostpointercapture', 'contextmenu', 'touchcancel', 'click']) window.addEventListener(t, (e) => log(`${t}${(e as Event).defaultPrevented ? '!' : ''}`), true);

function List() {
  const [items, setItems] = useState(['A', 'B', 'C', 'D', 'E']);
  window.__order = () => items;
  const els = useRef<(HTMLLIElement | null)[]>([]);
  const ul = useRef<HTMLUListElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const g = useReorderGesture({
    enabled: true,
    count: items.length,
    getItem: (i) => els.current[i] ?? null,
    getContainer: () => ul.current,
    getBox: () => box.current,
    onMove: (from, to) => setItems((cur) => moveItem(cur, from, to)),
    describeMove: (p, t) => `Moved to ${p} of ${t}`,
  });
  return (
    <div ref={box} data-box>
      <ul ref={ul} style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: chips ? 'row' : 'column', flexWrap: 'wrap', gap: 8 }}>
        {g.order.map((i) => (
          <li key={items[i]} ref={(el) => void (els.current[i] = el)}>
            <span
              data-row={items[i]}
              onPointerDown={(e) => g.onPointerDown(e, i)}
              onKeyDown={(e) => g.onKeyDown(e, i)}
              onClickCapture={g.onClickCapture}
              onContextMenu={g.onContextMenu}
              tabIndex={0}
              style={{ display: 'flex', alignItems: 'center', minHeight: 44, padding: '0 12px', ...(chips ? { width: 80 } : {}), background: '#eee', borderRadius: 8, opacity: g.drag?.from === i ? 0 : 1, ...(q.get('css') === 'none' ? {} : { touchAction: 'pan-y', userSelect: 'none', WebkitTouchCallout: 'none' } as React.CSSProperties) }}
            >
              {q.get('img') ? <img alt="" draggable={q.get('img') === 'drag'} width={60} height={30} src="data:image/gif;base64,R0lGODlhAQABAIAAAAUEBAAAACwAAAAAAQABAAACAkQBADs=" /> : null}
              {items[i]}
              <button type="button" data-chip-action style={{ marginInlineStart: 'auto', minWidth: 44, minHeight: 44 }}>
                x
              </button>
            </span>
          </li>
        ))}
      </ul>
      {g.drag && (
        <div aria-hidden ref={g.floatRef} data-float style={{ position: 'fixed', left: 0, top: 0, width: g.drag.w, height: g.drag.h, background: '#9cf', willChange: 'transform', pointerEvents: 'none', zIndex: 99 }}>
          {items[g.drag.from]}
        </div>
      )}
    </div>
  );
}

const sheet = q.get('where') === 'sheet';
document.documentElement.dir = q.get('dir') === 'rtl' ? 'rtl' : 'ltr';
createRoot(document.getElementById('root')!).render(
  sheet ? (
    <div data-sheet style={{ position: 'fixed', insetInline: 0, bottom: 0, height: '60vh', overflowY: 'auto', background: '#fff', padding: 16 }}>
      <div style={{ height: 120 }}>intro</div>
      <List />
      <div style={{ height: 900 }}>after</div>
    </div>
  ) : (
    <div style={{ padding: 16 }}>
      <div style={{ height: 160 }}>intro</div>
      <List />
      <div style={{ height: 1600 }}>after</div>
    </div>
  ),
);

import { useTranslation } from 'react-i18next';
import { Check, Images } from 'lucide-react';
import { mv, popFrom, type SceneProps } from './common';

const CARD = { w: 112, h: 84 };
const COLS = 3;
const GAP_X = 14;
const LEFT = (400 - (COLS * CARD.w + (COLS - 1) * GAP_X)) / 2;
const TOP = 66;
const ROW = CARD.h + 40;

/** Where each picture lies while the pile is still messy, and how it is turned (a hand-made scatter, the same every time). */
const MESSY = [
  { x: 92, y: 112, r: -12 },
  { x: 196, y: 146, r: 8 },
  { x: 150, y: 188, r: -5 },
  { x: 246, y: 120, r: 14 },
  { x: 110, y: 222, r: 7 },
  { x: 214, y: 214, r: -10 },
];

const DROP_AT = 0;
const DROP_STEP = 160;
const SORT_AT = 1900;
const SORT_STEP = 140;

/** "Messy photos drop in and sort themselves": the sample case's own drawn pictures fall in, then each one goes to its category with its name. */
export function PhotosScene({ set, t, still, gentle, rtl }: SceneProps) {
  const { t: tr } = useTranslation();
  const { photos } = set.data;
  const sortedAt = (i: number) => SORT_AT + i * SORT_STEP;
  const allSorted = t >= sortedAt(photos.length - 1) + 500;
  return (
    <div className="absolute inset-0" data-scene="photos" dir={rtl ? 'rtl' : 'ltr'}>
      <div className="absolute inset-x-[18px] top-[16px] flex items-center justify-between text-white">
        <span className="flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-[13px] font-bold">
          <Images className="size-4" aria-hidden />
          {tr('home.film.scene.photos')}
        </span>
        <span className="flex items-center gap-1.5 rounded-full bg-ok-fill px-3 py-1.5 text-[12.5px] font-bold text-white" style={{ ...mv(still, 400, gentle), opacity: allSorted ? 1 : 0 }}>
          <Check className="size-3.5" strokeWidth={3} aria-hidden />
          {tr('home.film.scene.sorted', { count: photos.length })}
        </span>
      </div>
      {photos.map((p, i) => {
        const col = i % COLS;
        const row = Math.floor(i / COLS);
        const home = { x: LEFT + col * (CARD.w + GAP_X), y: TOP + row * ROW };
        const m = MESSY[i % MESSY.length]!;
        const phase = t < DROP_AT + i * DROP_STEP ? 'out' : t < sortedAt(i) ? 'messy' : 'sorted';
        const url = set.pictures.photos[i];
        const tick = (
          <span
            className="absolute bottom-1 end-1 grid size-[18px] place-items-center rounded-full bg-ok-fill text-white shadow-sm"
            style={{ ...mv(still, 300, gentle), opacity: t >= sortedAt(i) + 450 ? 1 : 0, transform: t >= sortedAt(i) + 450 ? 'scale(1)' : `scale(${popFrom(gentle, 0.5)})` }}
          >
            <Check className="size-3" strokeWidth={3.5} aria-hidden />
          </span>
        );
        const card = (at: { x: number; y: number; r: number; o: number }, ms: number, withTick: boolean, key?: string) => (
          <div
            key={key}
            className="absolute left-0 top-0 overflow-hidden rounded-lg bg-white shadow-lg ring-1 ring-black/15 will-change-transform"
            style={{ ...mv(still, ms, gentle), width: CARD.w, height: CARD.h, opacity: at.o, transform: `translate(${at.x}px, ${at.y}px) rotate(${at.r}deg)` }}
          >
            {url && <img src={url} alt="" draggable={false} decoding="async" className="size-full object-cover" />}
            {withTick && tick}
          </div>
        );
        return (
          <div key={p.file}>
            {gentle ? (
              <>
                {/* Gentle: nothing flies or slides. The picture fades in where it lies in the pile, then fades out there while the same picture fades in at its place in the sorted rows. */}
                {card({ x: m.x, y: m.y, r: m.r, o: phase === 'messy' ? 1 : 0 }, 650, false, 'pile')}
                {card({ x: home.x, y: home.y, r: 0, o: phase === 'sorted' ? 1 : 0 }, 650, true, 'rows')}
              </>
            ) : (
              card(phase === 'out' ? { x: m.x, y: -120, r: m.r * 2, o: 0 } : phase === 'messy' ? { x: m.x, y: m.y, r: m.r, o: 1 } : { x: home.x, y: home.y, r: 0, o: 1 }, phase === 'sorted' ? 650 : 550, true)
            )}
            <div
              className="absolute left-0 top-0 truncate text-center text-[11.5px] font-semibold text-white"
              style={{ ...mv(still, 400, gentle), opacity: t >= sortedAt(i) + 200 ? 1 : 0, width: CARD.w, transform: `translate(${home.x}px, ${home.y + CARD.h + 7}px)` }}
            >
              {p.label}
            </div>
          </div>
        );
      })}
    </div>
  );
}

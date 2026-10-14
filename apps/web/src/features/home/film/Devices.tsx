/**
 * The three things a case becomes, drawn as the film shows them: a slide on a laptop, a page of the PDF, the web page on a phone. Plain divs and the real
 * pictures (made by the app's own export engines for the drawn sample case). The same drawing is the poster of the film (everything in its place) and the
 * "files" beat (each one comes forward in turn), so what a slow phone shows first is what the film ends on.
 */
import { cx } from '@/ui/primitives';

/** The size every scene is drawn at; the stage scales it to fit the box it has. */
export const ART_W = 400;
export const ART_H = 380;

/** One thing on the stage: where it stands (`x`, `y` of its centre offset from home), its size, turn and how visible it is. */
export interface ActorState {
  dx: number;
  dy: number;
  scale: number;
  rotate: number;
  opacity: number;
}

export const AT_HOME: ActorState = { dx: 0, dy: 0, scale: 1, rotate: 0, opacity: 1 };

export interface DevicesState {
  laptop: ActorState;
  pdf: ActorState;
  phone: ActorState;
  /** Which screen of the web page the phone shows (0 = the top). */
  webAt: number;
}

export const ALL_HOME: DevicesState = { laptop: AT_HOME, pdf: { ...AT_HOME, rotate: -3 }, phone: AT_HOME, webAt: 0 };

interface Pictures {
  slide: string;
  pdf: string;
  web: string[];
}

interface DevicesProps {
  pictures: Pictures;
  state: DevicesState;
  words: { powerpoint: string; pdf: string; web: string };
  /** A right-to-left language: the arrangement is mirrored (the laptop on the right, the phone on the left). */
  rtl: boolean;
  /** No movement between states: it simply is where it should be. */
  still?: boolean;
  /** Gentle motion: the same changes, but slower, as crossfades (nothing flies to the middle, no zoom, the phone's page fades from one screen to the next). */
  gentle?: boolean;
}

const LAPTOP = { x: 10, y: 26, w: 292 };
const PDF = { x: 22, y: 226, w: 206 };
const PHONE = { x: 272, y: 116, w: 118 };

/** The pixel size of the phone's screen, which holds a 390 x 800 picture of the page. */
const PHONE_SCREEN_W = PHONE.w - 10;
const PHONE_SCREEN_H = Math.round((PHONE_SCREEN_W * 800) / 390);

const actorStyle = (home: { x: number; y: number; w: number }, a: ActorState, rtl: boolean) => ({
  left: rtl ? ART_W - home.x - home.w : home.x,
  top: home.y,
  width: home.w,
  opacity: a.opacity,
  transform: `translate(${rtl ? -a.dx : a.dx}px, ${a.dy}px) scale(${a.scale}) rotate(${rtl ? -a.rotate : a.rotate}deg)`,
});

function Pill({ children, className }: { children: string; className?: string }) {
  return <span className={cx('absolute z-10 rounded-full bg-surface px-2.5 py-1 text-[11px] font-bold leading-none text-ink shadow-md', className)}>{children}</span>;
}

export function Devices({ pictures, state, words, rtl, still, gentle }: DevicesProps) {
  const move = still ? '' : gentle ? 'transition-[transform,opacity] duration-[1040ms] ease-[cubic-bezier(.2,.8,.2,1)]' : 'transition-[transform,opacity] duration-[650ms] ease-[cubic-bezier(.2,.8,.2,1)]';
  const webStyle = { height: PHONE_SCREEN_H * Math.max(1, pictures.web.length), transform: `translateY(${-PHONE_SCREEN_H * Math.min(state.webAt, Math.max(0, pictures.web.length - 1))}px)` };
  const dir = rtl ? 'end-2' : 'start-2';
  return (
    <div className="absolute inset-0" data-testid="film-devices">
      {/* the page of the PDF, behind the others */}
      <div className={cx('absolute z-0 will-change-transform', move)} style={actorStyle(PDF, state.pdf, rtl)} data-actor="pdf">
        <div className="overflow-hidden rounded-[3px] bg-white shadow-lg ring-1 ring-black/10">
          <img src={pictures.pdf} alt="" draggable={false} decoding="async" className="block aspect-[16/9] w-full" />
        </div>
        <Pill className={cx('-top-3', dir)}>{words.pdf}</Pill>
      </div>

      {/* the slide on a laptop */}
      <div className={cx('absolute z-[1] will-change-transform', move)} style={actorStyle(LAPTOP, state.laptop, rtl)} data-actor="laptop">
        <div className="rounded-t-[10px] bg-stage p-[6px] shadow-lg">
          <div className="overflow-hidden rounded-[3px] bg-white">
            <img src={pictures.slide} alt="" draggable={false} decoding="async" className="block aspect-[16/9] w-full" />
          </div>
        </div>
        <div className="mx-[-12px] h-[8px] rounded-b-[8px] bg-stage shadow-md ring-1 ring-white/10" />
        <Pill className={cx('-top-3', dir)}>{words.powerpoint}</Pill>
      </div>

      {/* the web page on a phone, in front */}
      <div className={cx('absolute z-[2] will-change-transform', move)} style={actorStyle(PHONE, state.phone, rtl)} data-actor="phone">
        <div className="rounded-[18px] bg-stage p-[5px] shadow-xl ring-1 ring-white/10">
          <div className="relative overflow-hidden rounded-[13px] bg-black" style={{ width: PHONE_SCREEN_W, height: PHONE_SCREEN_H }}>
            {gentle ? (
              <div className="relative size-full">
                {pictures.web.map((src, i) => (
                  <img
                    key={src}
                    src={src}
                    alt=""
                    draggable={false}
                    decoding="async"
                    className={cx('absolute inset-x-0 top-0 block w-full', !still && 'transition-opacity duration-[1100ms] ease-in-out')}
                    style={{ height: PHONE_SCREEN_H, opacity: i === Math.min(state.webAt, Math.max(0, pictures.web.length - 1)) ? 1 : 0 }}
                    data-frame={i}
                  />
                ))}
              </div>
            ) : (
              <div className={cx('w-full', still ? '' : 'transition-transform duration-[700ms] ease-[cubic-bezier(.4,0,.2,1)]')} style={webStyle}>
                {pictures.web.map((src, i) => (
                  <img key={src} src={src} alt="" draggable={false} decoding="async" className="block w-full" style={{ height: PHONE_SCREEN_H }} data-frame={i} />
                ))}
              </div>
            )}
          </div>
        </div>
        <Pill className={cx('-top-3', dir)}>{words.web}</Pill>
      </div>
    </div>
  );
}

/** The poster: all three in their places, the phone at the top of the page. */
export function posterState(): DevicesState {
  return ALL_HOME;
}

/**
 * The "files" beat: the slide first, then the PDF page, then the web page, each one coming to the middle for about two seconds, and at the end all three in
 * their places (the poster). `t` is the time since the beat began.
 */
export const FILES_PHASES = { slide: 0, pdf: 2000, web: 4000, all: 5800 } as const;

const CENTRE = { x: ART_W / 2, y: 178 };
const centreOf = (h: { x: number; y: number; w: number }, hh: number) => ({ x: h.x + h.w / 2, y: h.y + hh / 2 });

const HIDDEN = (a: ActorState): ActorState => ({ ...a, opacity: 0, scale: a.scale * 0.92 });

export function filesState(t: number, gentle = false): DevicesState {
  const lap = centreOf(LAPTOP, (LAPTOP.w - 12) * (9 / 16) + 20);
  const pdf = centreOf(PDF, PDF.w * (9 / 16));
  const phone = centreOf(PHONE, PHONE_SCREEN_H + 10);
  const focus = (c: { x: number; y: number }, scale: number, rotate = 0): ActorState => ({ dx: CENTRE.x - c.x, dy: CENTRE.y - c.y, scale, rotate, opacity: 1 });
  if (t >= FILES_PHASES.all) return { ...ALL_HOME, webAt: 0 };
  const idle = ALL_HOME;
  if (gentle) {
    // Gentle: nothing travels to the middle and nothing zooms. The three stay in their places; the one being talked about is lit (a hair larger) and the others fade back.
    const lit: ActorState = { ...AT_HOME, scale: 1.03 };
    const dim: ActorState = { ...AT_HOME, opacity: 0.22 };
    if (t >= FILES_PHASES.web) return { laptop: dim, pdf: { ...dim, rotate: -3 }, phone: lit, webAt: Math.min(2, Math.floor((t - FILES_PHASES.web) / 600)) };
    if (t >= FILES_PHASES.pdf) return { laptop: dim, pdf: { ...lit, rotate: -3 }, phone: dim, webAt: 0 };
    return { laptop: lit, pdf: { ...dim, rotate: -3 }, phone: dim, webAt: 0 };
  }
  if (t >= FILES_PHASES.web) return { laptop: HIDDEN(idle.laptop), pdf: HIDDEN(idle.pdf), phone: focus(phone, 1.4), webAt: Math.min(2, Math.floor((t - FILES_PHASES.web) / 600)) };
  if (t >= FILES_PHASES.pdf) return { laptop: HIDDEN(idle.laptop), pdf: focus(pdf, 1.55), phone: HIDDEN(idle.phone), webAt: 0 };
  return { laptop: focus(lap, 1.2), pdf: HIDDEN(idle.pdf), phone: HIDDEN(idle.phone), webAt: 0 };
}

import { useTranslation } from 'react-i18next';
import { Check, MessageCircle } from 'lucide-react';
import { mv, popFrom, rise, type SceneProps } from './common';

const BUBBLE_AT = 250;
const PHONE_AT = 600;
const SCROLL_AT = 1200;
const FEATURE_AT = 1300;
const FEATURE_STEP = 600;

const PHONE_W = 168;
const SCREEN_W = PHONE_W - 10;
const SCREEN_H = 300;
/** The patient page is a long page: only its top (the progress ring and the mouth) is pictured, scrolled slowly under the glass. */
const IMG_H = Math.round((SCREEN_W * 1100) / 390);

/** "The patient's progress page on a phone": the link arrives on WhatsApp, the page opens and shows where the treatment stands. */
export function PatientScene({ set, t, still, gentle, rtl }: SceneProps) {
  const { t: tr } = useTranslation();
  const first = (set.data.patient.name || '').split(/\s+/)[0] ?? '';
  const features = tr('home.film.scene.patientFeatures', { returnObjects: true }) as string[];
  const phoneOn = t >= PHONE_AT;
  const scrolled = t >= SCROLL_AT;
  const phoneLeft = rtl ? 16 : 400 - 16 - PHONE_W;
  const textLeft = rtl ? 16 + PHONE_W + 14 : 16;
  const textWidth = 400 - 16 - 16 - PHONE_W - 14;
  return (
    <div className="absolute inset-0" data-scene="patient" dir={rtl ? 'rtl' : 'ltr'}>
      <div className="absolute top-[26px] will-change-transform" style={{ left: phoneLeft, width: PHONE_W, ...mv(still, 700, gentle), opacity: phoneOn ? 1 : 0, transform: phoneOn ? 'none' : `translateY(${rise(gentle, 50)}px)` }}>
        <div className="rounded-[22px] bg-stage p-[5px] shadow-xl ring-1 ring-white/10">
          <div className="relative overflow-hidden rounded-[17px] bg-white" style={{ width: SCREEN_W, height: SCREEN_H }}>
            <img
              src={set.pictures.patient}
              alt=""
              draggable={false}
              decoding="async"
              className="block max-w-none"
              style={{ width: SCREEN_W, height: IMG_H, transform: scrolled ? `translateY(${-(IMG_H - SCREEN_H) * (gentle ? 0.3 : 0.6)}px)` : 'none', transition: still ? undefined : `transform ${gentle ? 4200 : 2600}ms cubic-bezier(.45,0,.25,1)` }}
            />
          </div>
        </div>
      </div>

      <div className="absolute top-[40px]" style={{ left: textLeft, width: textWidth }}>
        <div className="rounded-2xl bg-[#d9fdd3] p-2.5 text-[#111b21] shadow-lg" style={{ ...mv(still, 500, gentle), opacity: t >= BUBBLE_AT ? 1 : 0, transform: t >= BUBBLE_AT ? 'none' : `translateY(${-rise(gentle, 14)}px) scale(${popFrom(gentle, 0.92)})` }}>
          <p className="mb-1 flex items-center gap-1 text-[10.5px] font-bold text-[#128c7e]">
            <MessageCircle className="size-3" aria-hidden />
            {tr('home.film.scene.whatsapp')}
          </p>
          <p className="text-[12px] leading-snug">{tr('home.film.scene.bubble', { name: first })}</p>
          <p className="mt-1 text-[12px] font-semibold text-[#027eb5] underline" dir="ltr">
            {tr('home.film.scene.bubbleLink')}
          </p>
        </div>
        <ul className="mt-4 flex flex-col gap-2">
          {features.map((f, i) => {
            const on = t >= FEATURE_AT + i * FEATURE_STEP;
            return (
              <li key={f} className="flex items-center gap-2 text-[12.5px] font-bold text-white" style={{ ...mv(still, 400, gentle), opacity: on ? 1 : 0, transform: on ? 'none' : `translateX(${rtl ? -12 : 12}px)` }}>
                <span className="grid size-5 shrink-0 place-items-center rounded-full bg-ok-fill text-white">
                  <Check className="size-3" strokeWidth={3.5} aria-hidden />
                </span>
                {f}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

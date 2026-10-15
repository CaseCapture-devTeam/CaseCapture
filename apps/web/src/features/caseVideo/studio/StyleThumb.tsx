import type { CSSProperties, ReactNode } from 'react';
import { VIDEO_STYLES, type VideoStyleId } from '@/features/export/video/style';

/**
 * The live picture on a look's card: two tiny scenes that take turns the way that look moves between scenes (fade, slide, zoom or rise), at the look's own pace, drawn
 * from the look's own tokens (`VIDEO_STYLES`): its colours, how its titles are dressed, how round its cards are. The four looks that tell the story another way (big moving
 * words, a journey map, a phone, a documentary) have a picture of their own idea: words under a picture with a bar that fills, a road with stations, a phone, black bars.
 * Pure markup and CSS (`.vs-thumb` in index.css, which keeps moving gently under "less motion"); it draws no film frame, so eight of them cost nothing on a phone. It is a
 * picture only: the card carries the words.
 */

const alpha = (hex: string, a: number): string => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};

type Look = (typeof VIDEO_STYLES)[VideoStyleId];

const OTHER: readonly VideoStyleId[] = ['words', 'journey', 'phone', 'documentary'];

function otherScenes(id: VideoStyleId, s: Look): ReactNode {
  const photo: CSSProperties = { background: `linear-gradient(135deg, ${s.accent}, ${s.deep})` };
  switch (id) {
    case 'words':
      return (
        <>
          <div className="vs-scene vs-a" style={{ gap: 4 }}>
            <i className="block h-[3px] w-full rounded-full" style={{ background: alpha(s.ink, 0.25) }}>
              <i className="block h-full w-[35%] rounded-full" style={{ background: s.accent }} />
            </i>
            <i className="vs-photo block min-h-0 flex-[1.3] rounded-[5px]" style={photo} />
            <i className="mx-auto block h-[9px] w-[70%] rounded-sm" style={{ background: s.ink }} />
            <i className="mx-auto block h-[9px] w-[44%] rounded-sm" style={{ background: s.accent }} />
          </div>
          <div className="vs-scene vs-b" style={{ gap: 4 }}>
            <i className="block h-[3px] w-full rounded-full" style={{ background: alpha(s.ink, 0.25) }}>
              <i className="block h-full w-[70%] rounded-full" style={{ background: s.accent }} />
            </i>
            <i className="mx-auto my-auto block size-[34px] rounded-full" style={{ background: s.accent }} />
            <i className="mx-auto block h-[9px] w-[58%] rounded-sm" style={{ background: s.accent }} />
            <i className="mx-auto block h-[9px] w-[76%] rounded-sm" style={{ background: s.ink }} />
          </div>
        </>
      );
    case 'journey':
      return (
        <>
          {[0, 1].map((n) => (
            <div key={n} className={`vs-scene ${n ? 'vs-b' : 'vs-a'}`} style={{ background: s.bg, gap: 5 }}>
              <span className="relative block h-[16px] w-full">
                <i className="absolute inset-x-0 top-1/2 block h-[3px] -translate-y-1/2 rounded-full" style={{ background: alpha(s.ink, 0.18) }} />
                <i className="absolute start-0 top-1/2 block h-[3px] -translate-y-1/2 rounded-full" style={{ background: s.accent, width: n ? '72%' : '34%' }} />
                {[8, 38, 68, 92].map((x, i) => (
                  <i
                    key={x}
                    className="absolute top-1/2 block size-[9px] -translate-y-1/2 rounded-full border-2"
                    style={{ insetInlineStart: `${x}%`, background: (n ? i < 3 : i < 2) ? s.accent : s.surface, borderColor: s.accent }}
                  />
                ))}
              </span>
              <span className="flex min-h-0 flex-1 flex-col gap-[3px] rounded-[6px] p-[5px]" style={{ background: s.surface, boxShadow: `0 1px 4px ${alpha(s.ink, 0.18)}` }}>
                <i className="block h-[5px] w-[50%] rounded-sm" style={{ background: s.ink }} />
                <i className="vs-photo block min-h-0 flex-1 rounded-[4px]" style={photo} />
              </span>
            </div>
          ))}
        </>
      );
    case 'phone':
      return (
        <>
          {[0, 1].map((n) => (
            <div key={n} className={`vs-scene ${n ? 'vs-b' : 'vs-a'}`} style={{ alignItems: 'center', justifyContent: 'center', padding: 6 }}>
              <span className="flex h-full w-[46%] flex-col gap-[3px] overflow-hidden rounded-[9px] border-[3px] p-[3px]" style={{ borderColor: '#0d1118', background: s.surface }}>
                <i className="block h-[5px] w-[60%] rounded-sm" style={{ background: s.ink }} />
                {n ? (
                  <>
                    <i className="block h-[12px] w-full rounded-[3px]" style={{ background: alpha(s.ink2, 0.3) }} />
                    <i className="vs-photo block min-h-0 flex-1 rounded-[3px]" style={photo} />
                  </>
                ) : (
                  <>
                    <i className="vs-photo block min-h-0 flex-1 rounded-[3px]" style={photo} />
                    <i className="block h-[12px] w-full rounded-[3px]" style={{ background: alpha(s.ink2, 0.3) }} />
                  </>
                )}
              </span>
            </div>
          ))}
        </>
      );
    default:
      return (
        <>
          {[0, 1].map((n) => (
            <div key={n} className={`vs-scene ${n ? 'vs-b' : 'vs-a'}`} style={{ background: s.bg, padding: 0, gap: 0 }}>
              <i className="block h-[14%] w-full" style={{ background: '#000' }} />
              <span className="relative block min-h-0 flex-1">
                <i className="vs-photo absolute inset-x-[14%] inset-y-[10%] block" style={{ ...photo, borderRadius: 2 }} />
                <i className="absolute bottom-[8%] block h-[2px] w-[22%]" style={{ background: s.accent, insetInlineStart: '8%' }} />
              </span>
              <i className="block h-[14%] w-full" style={{ background: '#000' }} />
            </div>
          ))}
        </>
      );
  }
}

export function StyleThumb({ id }: { id: VideoStyleId }) {
  const s = VIDEO_STYLES[id];
  const radius = Math.max(3, Math.round(s.radius * 0.2));
  const style = { background: s.bg, '--cue-d': `${(4.4 * s.pace).toFixed(2)}s` } as CSSProperties;
  const title = (() => {
    switch (s.title) {
      case 'band':
        return (
          <span className="block rounded-[3px] p-[3px]" style={{ background: s.accent }}>
            <i className="block h-[7px] w-[62%] rounded-sm" style={{ background: '#ffffff' }} />
          </span>
        );
      case 'rule':
        return (
          <span className="mx-auto flex w-[70%] flex-col items-center gap-[3px]">
            <i className="block h-[7px] w-full rounded-sm" style={{ background: s.ink }} />
            <i className="block h-[2px] w-[40%]" style={{ background: s.accent }} />
          </span>
        );
      case 'pill':
        return <i className="block h-[14px] w-[58%] rounded-full" style={{ background: s.accent }} />;
      default:
        return (
          <span className="flex w-[68%] flex-col gap-[3px]">
            <i className="block h-[8px] w-full rounded-sm" style={{ background: s.ink }} />
            <i className="block h-[3px] w-[55%] rounded-sm" style={{ background: s.accent }} />
          </span>
        );
    }
  })();
  const other = OTHER.includes(id);
  return (
    <div className="vs-thumb cue-gentle aspect-[4/3] w-full rounded-lg" data-testid={`style-thumb-${id}`} data-t={s.transition.kind === 'dip' ? 'fade' : s.transition.kind} data-title={s.title} aria-hidden style={style}>
      {other ? (
        otherScenes(id, s)
      ) : (
        <>
          <div className="vs-scene vs-a">
            {title}
            <i className="block h-[3px] w-[80%] rounded-sm" style={{ background: alpha(s.ink2, 0.55) }} />
            <i className="vs-photo mt-[2px] block min-h-0 flex-1" style={{ borderRadius: radius, background: `linear-gradient(135deg, ${s.accent}, ${s.deep})`, boxShadow: `0 2px 6px ${alpha(s.deep, 0.35)}` }} />
          </div>
          <div className="vs-scene vs-b">
            <i className="block h-[7px] w-[46%] rounded-sm" style={{ background: s.ink, opacity: 0.85 }} />
            {[78, 64, 70].map((w, i) => (
              <span key={i} className="flex flex-1 items-center gap-[5px] px-[6px]" style={{ background: s.surface, borderRadius: radius, boxShadow: `0 1px 3px ${alpha(s.ink, 0.12)}` }}>
                <i className="block size-[7px] shrink-0 rounded-full" style={{ background: i === 0 ? '#10b981' : s.accent }} />
                <i className="block h-[3px] rounded-sm" style={{ width: `${w}%`, background: alpha(s.ink2, 0.6) }} />
              </span>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

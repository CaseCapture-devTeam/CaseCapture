import type { CSSProperties } from 'react';
import { VIDEO_STYLES, type VideoStyleId } from '@/features/export/video/style';

/**
 * The live picture on a look's card: two tiny scenes that take turns the way that look moves between scenes (fade, slide, zoom or rise), at the look's own pace, drawn
 * from the look's own tokens (`VIDEO_STYLES`): its colours, how its titles are dressed, how round its cards are. Pure markup and CSS (`.vs-thumb` in index.css, which keeps
 * moving gently under "less motion"); it draws no film frame, so four of them cost nothing on a phone. It is a picture only: the card carries the words.
 */

const alpha = (hex: string, a: number): string => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};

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
  return (
    <div className="vs-thumb cue-gentle aspect-[4/3] w-full rounded-lg" data-testid={`style-thumb-${id}`} data-t={s.transition.kind} data-title={s.title} aria-hidden style={style}>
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
    </div>
  );
}

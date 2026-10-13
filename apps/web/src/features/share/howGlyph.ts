/**
 * The geometry and the markup of the "How it works" glyph (24 x 24 grid, stroke 2). One source for the app's button (`HowItWorksGlyph.tsx`) and for the closing card
 * inside the shared page (`visit.ts`), which is a separate document and builds the same picture from this text. The keyframes are written out twice (here in
 * `HOW_GLYPH_STYLE`, and in styles/index.css for the app) and a test keeps the two identical.
 */
export const HOW_GLYPH_FRAME = { x: 2, y: 2, width: 11, height: 14, rx: 3 } as const;
export const HOW_GLYPH_LINES = ['M16.5 4.5H22', 'M16.5 9H21', 'M16.5 13.5H19.5'] as const;
export const HOW_GLYPH_TICK = 'M13.5 19l3 3 5.5-5';

/** The glyph as markup for a page that has no React (the closing card of a shared case). */
export const HOW_GLYPH_SVG =
  '<svg class="hm-g" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
  `<g class="hm-fl"><rect class="hm-d hm-f" pathLength="1" x="${HOW_GLYPH_FRAME.x}" y="${HOW_GLYPH_FRAME.y}" width="${HOW_GLYPH_FRAME.width}" height="${HOW_GLYPH_FRAME.height}" rx="${HOW_GLYPH_FRAME.rx}"/>` +
  HOW_GLYPH_LINES.map((d, i) => `<path class="hm-d hm-l${i + 1}" pathLength="1" d="${d}"/>`).join('') +
  `</g><g class="hm-tk"><path class="hm-d hm-t" pathLength="1" d="${HOW_GLYPH_TICK}"/></g></svg>`;

/**
 * The keyframes, with no spaces: the same text as in styles/index.css once its spaces are taken out. Each shape draws its outline (dash offset 1 to 0, with a quick fade-in
 * over its first 2 % so a round cap never shows as a lone dot) in its own part of the 3.6 s: frame 4-28 %, lines 30-44 / 36-50 / 42-56 %, tick 58-70 %; the whole glyph rests
 * until 90 % and fades by 97 %, back to blank for the next round.
 */
export const HOW_GLYPH_KEYFRAMES =
  '@keyframes hm-o{0%,90%{opacity:1}97%,100%{opacity:0}}' +
  '@keyframes hm-f{0%,4%{stroke-dashoffset:1;opacity:0}6%{opacity:1}28%,100%{stroke-dashoffset:0;opacity:1}}' +
  '@keyframes hm-1{0%,30%{stroke-dashoffset:1;opacity:0}32%{opacity:1}44%,100%{stroke-dashoffset:0;opacity:1}}' +
  '@keyframes hm-2{0%,36%{stroke-dashoffset:1;opacity:0}38%{opacity:1}50%,100%{stroke-dashoffset:0;opacity:1}}' +
  '@keyframes hm-3{0%,42%{stroke-dashoffset:1;opacity:0}44%{opacity:1}56%,100%{stroke-dashoffset:0;opacity:1}}' +
  '@keyframes hm-t{0%,58%{stroke-dashoffset:1;opacity:0}60%{opacity:1}70%,100%{stroke-dashoffset:0;opacity:1}}';

/**
 * The glyph's rules for the card inside the shared page. The base style is the FINISHED picture (everything drawn); the movement is added only for people who did not
 * ask for less motion, and `reduce` switches it off again, so nobody ever sees an empty or flickering icon. In a right-to-left page the frame and lines are mirrored and
 * the tick moves to the mirrored place (its shape is not mirrored).
 */
export const HOW_GLYPH_STYLE =
  '.hm-g{flex:none;display:block}.hm-d{stroke-dasharray:1;stroke-dashoffset:0}' +
  '[dir=rtl] .hm-fl{transform:scaleX(-1);transform-origin:12px 12px}[dir=rtl] .hm-tk{transform:translateX(-11.5px)}' +
  HOW_GLYPH_KEYFRAMES +
  '@media (prefers-reduced-motion:no-preference){.hm-g{animation:hm-o 3.6s linear infinite}.hm-d{animation-duration:3.6s;animation-iteration-count:infinite;animation-timing-function:cubic-bezier(.4,0,.2,1)}' +
  '.hm-f{animation-name:hm-f}.hm-l1{animation-name:hm-1}.hm-l2{animation-name:hm-2}.hm-l3{animation-name:hm-3}.hm-t{animation-name:hm-t}}' +
  '@media (prefers-reduced-motion:reduce){.hm-g,.hm-d{animation:none!important}}';

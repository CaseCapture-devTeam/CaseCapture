/**
 * The geometry and the markup of the "How it works" glyph (24 x 24 grid, stroke 2). One source for the app's button (`HowItWorksGlyph.tsx`) and for the closing card
 * inside the shared page (`visit.ts`), which is a separate document and builds the same picture from this text. The keyframes are written out twice (here in
 * `HOW_GLYPH_STYLE`, and in styles/index.css for the app) and a test keeps the two identical. The golden ring round the button ("HOW_RING_*") is built the same way.
 */
export const HOW_GLYPH_FRAME = { x: 2, y: 2, width: 11, height: 14, rx: 3 } as const;
export const HOW_GLYPH_LINES = ['M16.5 4.5H22', 'M16.5 9H21', 'M16.5 13.5H19.5'] as const;
export const HOW_GLYPH_TICK = 'M13.5 19l3 3 5.5-5';

/** The glyph as markup for a page that has no React (the closing card of a shared case). */
export const HOW_GLYPH_SVG =
  '<svg class="hm-g cue-gentle" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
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
 * The glyph's rules for the card inside the shared page. The base style is the FINISHED picture and the movement is on by default, so the picture moves on every phone. For
 * people who asked for less motion the elements wear `cue-gentle`, whose rule (below, the same one as in styles/index.css: this card is a separate document and has none of the
 * app's css) takes the duration back 1.6 times slower: opacity and a thin outline being drawn, nothing slides or scales. Nobody sees an empty or flickering icon.
 * In a right-to-left page the frame and lines are mirrored and the tick moves to the mirrored place (its shape is not mirrored).
 */
export const HOW_GLYPH_STYLE =
  '.hm-g{flex:none;display:block;--cue-d:3.6s;animation:hm-o var(--cue-d) linear infinite}' +
  '.hm-d{stroke-dasharray:1;stroke-dashoffset:0;animation-duration:var(--cue-d);animation-iteration-count:infinite;animation-timing-function:cubic-bezier(.4,0,.2,1)}' +
  '[dir=rtl] .hm-fl{transform:scaleX(-1);transform-origin:12px 12px}[dir=rtl] .hm-tk{transform:translateX(-11.5px)}' +
  HOW_GLYPH_KEYFRAMES +
  '.hm-f{animation-name:hm-f}.hm-l1{animation-name:hm-1}.hm-l2{animation-name:hm-2}.hm-l3{animation-name:hm-3}.hm-t{animation-name:hm-t}';

/**
 * "Move gently anyway" for the card (see styles/index.css): under "less motion" a `cue-gentle` element keeps its animation, 1.6 times slower. `--cue-d` is the normal duration
 * each cue declares.
 */
export const CUE_GENTLE_STYLE =
  '@media (prefers-reduced-motion:reduce){.cue-gentle,.cue-gentle *,.cue-gentle::before,.cue-gentle::after{animation-duration:calc(var(--cue-d,2.5s)*1.6)!important}}';

/** The ring of light round the button, as markup for the card: an empty, decorative span laid over the button's edge (the button must be `position:relative`). */
export const HOW_RING_HTML = '<span class="hm-ring cue-gentle" aria-hidden="true"></span>';

/**
 * The angles of the ring's turn, with no spaces: the same text as in styles/index.css once its spaces are taken out. A plain turn would race along the long sides of the
 * pill and crawl at its ends; this table was worked out for a button about 3.2 times as wide as it is tall (142 x 44 px, between the English and the Arabic word) so that the
 * head of the light covers equal lengths of the edge in equal times. 24 steps, played with `linear`.
 */
export const HOW_RING_KEYFRAMES =
  '@keyframes hm-ring{0%{transform:rotate(0deg)}4.2%{transform:rotate(35.7deg)}8.3%{transform:rotate(60.4deg)}12.5%{transform:rotate(73.7deg)}16.7%{transform:rotate(81.2deg)}20.8%{transform:rotate(89.4deg)}25%{transform:rotate(100deg)}29.2%{transform:rotate(111.1deg)}33.3%{transform:rotate(121.4deg)}37.5%{transform:rotate(128.9deg)}41.7%{transform:rotate(137.2deg)}45.8%{transform:rotate(152.3deg)}50%{transform:rotate(180deg)}54.2%{transform:rotate(215.7deg)}58.3%{transform:rotate(240.4deg)}62.5%{transform:rotate(253.7deg)}66.7%{transform:rotate(261.2deg)}70.8%{transform:rotate(269.4deg)}75%{transform:rotate(280deg)}79.2%{transform:rotate(291.1deg)}83.3%{transform:rotate(301.4deg)}87.5%{transform:rotate(308.9deg)}91.7%{transform:rotate(317.2deg)}95.8%{transform:rotate(332.3deg)}100%{transform:rotate(360deg)}}';

/**
 * The ring's rules for the card (the card has no access to the app's css, so the colours come from variables with literal fallbacks: the card's page defines none of them).
 * The base is a steady thin gold edge, which is all a browser without masks shows; where masks work, the span keeps only its 1.5 px edge (two stacked mask layers, one clipped
 * to the content box and subtracted from the whole box) and its ::before, a larger square holding a conic gradient (a comet), turns by `transform` only. In a right-to-left page
 * the whole ring is mirrored, so the light goes the other way round.
 */
export const HOW_RING_STYLE =
  HOW_RING_KEYFRAMES +
  '.hm-ring{--cue-d:3.4s;position:absolute;inset:-1px;border-radius:inherit;border:1px solid color-mix(in srgb,var(--reward,#f59e0b) 40%,transparent);pointer-events:none}' +
  '@supports ((-webkit-mask-composite:xor) or (mask-composite:exclude)){' +
  '.hm-ring{border:0;padding:1.5px;overflow:hidden;-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);mask-composite:exclude}' +
  '.hm-ring::before{content:"";position:absolute;inset-inline-start:-20%;top:50%;width:140%;aspect-ratio:1;margin-top:-70%;background:conic-gradient(transparent 0 65%,var(--reward,#fbbf24) 91%,var(--reward-spark,#fff3c4) 96%,transparent 100%);will-change:transform;animation:hm-ring var(--cue-d) linear infinite}}' +
  '[dir=rtl] .hm-ring{transform:scaleX(-1)}';

/**
 * Rules that keep the case page inside the width of a phone. They are written once and used twice: the page itself carries them (every page made from now on), and the share
 * page adds the SAME text to a page it opens (see `SHARE_BAR_STYLE` in `features/share/visit.ts`), because a link shared before was stored encrypted with the older style and can
 * never be rewritten.
 *
 * Why they are needed: the soft glows (`.glow`, `-10vw` past the edge) and the motion layers (drifting glows, tilt) stick out sideways. Inside a scrolling box that only said
 * `overflow-y`, the other axis becomes `auto` too, so the page could be dragged a few tens of pixels to the side ("moving right and left, not centred"). The reading is only
 * ever vertical (or, in slides, the deck's own horizontal scroller, which is left alone), so nothing here may scroll sideways. Long unbroken words and fixed-minimum columns
 * could do the same, so they get the same care.
 *
 * Everything is scoped to the page's own class names and does nothing to any other page. The print rules use `!important`, so printing is unchanged.
 */
export const FIT_CSS =
  // the vertical scroller and the scrolling sections of slides and cinematic: never sideways (slides keep `.m-slides .scroller`, which is more specific and scrolls on purpose)
  '.js .scroller{overflow-x:hidden}' +
  '.js .m-slides .sec,.js .m-cinematic .sec{overflow-x:hidden}' +
  // a section clips its glows and motion sideways only (they may still spill up and down); older viewers without `clip` are covered by the rules above
  '@supports (overflow:clip){.sec{overflow-x:clip}}' +
  // cinematic: the sections waiting to fade in are scaled up a little (and so wider than the screen): the box that holds them clips instead of being a box that can be moved
  '@supports (overflow:clip){.js .m-cinematic .scroller{overflow:clip}}' +
  // one column on a phone, and a column that may be narrower than its widest word
  '@media(max-width:820px){.arr-panel .colgrid{grid-template-columns:minmax(0,1fr)}.arr-panel .sec.cols,.arr-panel .sec.plan,.arr-panel .sec.steps,.arr-panel .sec.gal{grid-template-columns:minmax(0,1fr)}}' +
  '.arr-wide .colgrid{grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr))}' +
  '.arr-wide .grid{grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr))}' +
  '.arr-stack .grid{grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr))}' +
  // on a small screen the round navigation dots (fixed, 12 px from the edge, 11 px wide) have their own strip at the end of every section: text and photos stop before them instead of running under them
  '@media screen and (max-width:640px){.sec.sec{padding-inline-end:max(6vw,32px,calc(env(safe-area-inset-right,0px) + 32px))}html[dir=rtl] .sec.sec{padding-inline-end:max(6vw,32px,calc(env(safe-area-inset-left,0px) + 32px))}}' +
  // words with no break point (a long name, an address, a code) break instead of widening the page
  '.name,.stitle,.cc,.pill,.pl-k,.pl-v span,.tchips span,.tbody h3,.colcard h3,.colcard li,.noted li,.simple-list li,.reflist,.reflist li{overflow-wrap:anywhere}';

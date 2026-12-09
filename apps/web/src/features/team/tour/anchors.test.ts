import { afterEach, describe, expect, it } from 'vitest';
import { teamTourI18n } from './i18n';
import { CARD_WIDTH, EDGE, GAP, findAnchor, placeCard, sameBox } from './anchors';
import { TOUR_STEPS, WELCOME_POINTS, tourAnchor, type TourRole } from './steps';

const card = { width: CARD_WIDTH, height: 180 };
const view = { width: 1280, height: 800 };

describe('placeCard', () => {
  it('goes below the element, centred on it', () => {
    const p = placeCard({ left: 500, top: 100, width: 200, height: 40 }, card, view, false);
    expect(p.placement).toBe('below');
    expect(p.top).toBe(100 + 40 + GAP);
    expect(p.left).toBe(600 - CARD_WIDTH / 2);
  });

  it('flips above when there is no room below', () => {
    const p = placeCard({ left: 500, top: 700, width: 200, height: 40 }, card, view, false);
    expect(p.placement).toBe('above');
    expect(p.top).toBe(700 - GAP - card.height);
  });

  it('goes beside a tall element when it fits neither above nor below: the end side first, mirrored in RTL', () => {
    const tall = { left: 500, top: 20, width: 200, height: 760 };
    const ltr = placeCard(tall, card, view, false);
    expect(ltr.placement).toBe('end');
    expect(ltr.left).toBe(500 + 200 + GAP);
    const rtl = placeCard(tall, card, view, true);
    expect(rtl.placement).toBe('end');
    expect(rtl.left).toBe(500 - GAP - CARD_WIDTH);
  });

  it('uses the other side when the end side is cramped', () => {
    const wide = { left: 20, top: 20, width: 1000, height: 760 };
    expect(placeCard({ ...wide, left: 900, width: 360 }, card, view, false).placement).toBe('start');
    expect(placeCard({ ...wide, left: 20, width: 360 }, card, view, true).placement).toBe('start');
  });

  it('stays inside the screen at the edges', () => {
    const atStart = placeCard({ left: 0, top: 100, width: 40, height: 40 }, card, view, false);
    expect(atStart.left).toBe(EDGE);
    const atEnd = placeCard({ left: 1250, top: 100, width: 30, height: 40 }, card, view, false);
    expect(atEnd.left).toBe(view.width - CARD_WIDTH - EDGE);
  });

  it('sits over the roomiest part when nothing fits whole, kept on screen', () => {
    const everything = { left: 0, top: 0, width: 1280, height: 800 };
    const p = placeCard(everything, card, view, false);
    expect(p.placement).toBe('over');
    expect(p.top).toBeGreaterThanOrEqual(EDGE);
    expect(p.top + card.height).toBeLessThanOrEqual(view.height - EDGE);
  });
});

describe('findAnchor', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });
  const put = (html: string, hidden: string[] = []) => {
    document.body.innerHTML = html;
    // jsdom has no layout: say which marked elements are on screen.
    for (const el of document.querySelectorAll<HTMLElement>('[data-tour]')) {
      const on = !hidden.includes(el.id);
      el.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 10, bottom: 10, width: on ? 10 : 0, height: on ? 10 : 0, toJSON: () => ({}) });
    }
  };

  it('finds the element, or nothing when the page has none', () => {
    put('<button id="a" data-tour="manage"></button>');
    expect(findAnchor('manage')?.id).toBe('a');
    expect(findAnchor('waiting')).toBeNull();
  });

  it('ignores an element that is not on screen (a hidden tab)', () => {
    put('<div id="a" data-tour="waiting"></div>', ['a']);
    expect(findAnchor('waiting')).toBeNull();
  });

  it('with several elements, takes the one in the viewer’s own stage, else the first visible one', () => {
    put('<div><button id="x" data-tour="add-photo"></button></div><div id="mine" data-tour="my-stage"><button id="y" data-tour="add-photo"></button></div>');
    expect(findAnchor('add-photo')?.id).toBe('y');
    put('<button id="x" data-tour="add-photo"></button><button id="z" data-tour="add-photo"></button>', ['x']);
    expect(findAnchor('add-photo')?.id).toBe('z');
  });

  it('the stage itself is found as itself', () => {
    put('<div id="mine" data-tour="my-stage"><button data-tour="add-photo"></button></div>');
    expect(findAnchor('my-stage')?.id).toBe('mine');
  });

  it('tourAnchor makes the attribute for the page', () => {
    expect(tourAnchor('help')).toEqual({ 'data-tour': 'help' });
  });
});

describe('sameBox', () => {
  it('ignores sub-pixel noise', () => {
    expect(sameBox({ left: 1, top: 1, width: 5, height: 5 }, { left: 1.2, top: 1, width: 5, height: 5.1 })).toBe(true);
    expect(sameBox({ left: 1, top: 1, width: 5, height: 5 }, { left: 3, top: 1, width: 5, height: 5 })).toBe(false);
    expect(sameBox(null, null)).toBe(true);
    expect(sameBox(null, { left: 0, top: 0, width: 1, height: 1 })).toBe(false);
  });
});

describe('the tour definitions', () => {
  const roles: TourRole[] = ['contributor', 'viewer', 'lead'];

  it('each role has the steps and points of the brief, in order', () => {
    expect(TOUR_STEPS.contributor.map((s) => s.anchor)).toEqual(['photo-bar', 'tabs', 'my-stage', 'add-photo', 'comments', 'suggest', 'tab-activity', 'help']);
    expect(TOUR_STEPS.viewer.map((s) => s.anchor)).toEqual(['photo-bar', 'tabs', 'tab-activity', 'help']);
    expect(TOUR_STEPS.lead.map((s) => s.anchor)).toEqual(['manage', 'waiting', 'tabs', 'tab-track', 'tab-activity', 'help']);
    expect(WELCOME_POINTS.contributor.map((p) => p.id)).toEqual(['see', 'stage', 'photo', 'comment']);
    expect(WELCOME_POINTS.viewer.map((p) => p.id)).toEqual(['see', 'progress', 'activity']);
    expect(WELCOME_POINTS.lead.map((p) => p.id)).toEqual(['invite', 'decide', 'together', 'follow']);
  });

  it('the contributor’s “your stage” step looks on the Overview (the next-step strip); the stage controls are on the Track tab', () => {
    const tabs = Object.fromEntries(TOUR_STEPS.contributor.map((x) => [x.id, x.tab]));
    expect(tabs.myStage).toBe('overview');
    for (const id of ['addPhoto', 'comments', 'suggest'] as const) expect(tabs[id]).toBe('track');
  });

  it('every step and point has words in English and Arabic, with the same blanks', () => {
    const slots = (s: string) => [...s.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();
    for (const role of roles) {
      for (const s of TOUR_STEPS[role]) {
        for (const part of ['title', 'body'] as const) {
          const en = teamTourI18n.en.step[s.id][part];
          const ar = teamTourI18n.ar.step[s.id][part];
          expect(en.length, `${s.id}.${part}`).toBeGreaterThan(3);
          expect(slots(ar), `${s.id}.${part}`).toEqual(slots(en));
          if (s.usesLead && part === 'body') expect(en).toContain('{{lead}}');
        }
      }
      for (const p of WELCOME_POINTS[role]) {
        for (const part of ['title', 'body'] as const) {
          expect(slots(teamTourI18n.ar.point[p.id][part]), `${p.id}.${part}`).toEqual(slots(teamTourI18n.en.point[p.id][part]));
        }
      }
    }
  });
});

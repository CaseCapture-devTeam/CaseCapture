/**
 * PROTOTYPE ONLY (branch proto/diagnose-simple, never merged as it is): two simpler versions of the Diagnose screen, chosen with `?proto=a` or `?proto=b`
 * in the address (`?proto=off` goes back to today's screen). The choice is kept for the browser tab so the dentist can move between steps. Used only to take
 * real screenshots for the owner to choose from (GitHub issues #23 to #29).
 */
export type DiagnoseProto = 'a' | 'b' | null;

/** `?tabs=icons` (current tab with its name, the others as icons), `?tabs=bar` (seven small segments and the current name), `?tabs=today` (as it is). Kept for the browser tab. */
export type ProtoTabs = 'icons' | 'bar' | null;
export function readProtoTabs(): ProtoTabs {
  try {
    const q = new URLSearchParams(window.location.search).get('tabs');
    if (q === 'icons' || q === 'bar') {
      window.sessionStorage.setItem('protoTabs', q);
      return q;
    }
    if (q === 'today') {
      window.sessionStorage.removeItem('protoTabs');
      return null;
    }
    const s = window.sessionStorage.getItem('protoTabs');
    return s === 'icons' || s === 'bar' ? s : null;
  } catch {
    return null;
  }
}

/** `?clean=1`: no repeated page title and no chapter chain (the tab already says where you are); `?clean=0` back. `?calm=1`: one filled button per screen; `?calm=0` back. */
function flag(name: string): boolean {
  try {
    const q = new URLSearchParams(window.location.search).get(name);
    if (q === '1' || q === '0') window.sessionStorage.setItem(`proto-${name}`, q);
    // chosen by the owner: on in the new design (version B) unless switched off with =0
    return readDiagnoseProto() !== null && window.sessionStorage.getItem(`proto-${name}`) !== '0';
  } catch {
    return false;
  }
}
export const readProtoClean = (): boolean => flag('clean');
export const readProtoCalm = (): boolean => flag('calm');

/**
 * PROTOTYPE "try it" switches for the owner: ?try=2,4,5 turns the matching idea on for this browser tab (kept in sessionStorage); ?try=off clears them.
 * 2 = one line per step on Track, 4 = accept the usual treatment on Plan, 5 = Plan in two sections.
 */
export function readTry(n: 2 | 4 | 5 | 6 | 7 | 8): boolean {
  try {
    const q = new URLSearchParams(window.location.search).get('try');
    if (q !== null) {
      if (q === 'off' || q === '') window.sessionStorage.removeItem('proto-try');
      else window.sessionStorage.setItem('proto-try', q);
    }
    return (window.sessionStorage.getItem('proto-try') ?? '').split(',').includes(String(n));
  } catch {
    return false;
  }
}

/**
 * PROTOTYPE (owner 2026-11-28, "the side menu feels crowded"): `?menu=a` today's menu with the squeeze fixed, `?menu=b` the install
 * card becomes one slim line, `?menu=c` as b and "How it works" + "Support" fold into one "Help" line, the sync line goes and the sync icon + bell
 * sit at the end of the logo row (as on a phone's pages), `?menu=d` as c and the dentist's name row is the account fold (look, language, settings, log out). d is the default.
 */
export function readMenuLook(): 'a' | 'b' | 'c' | 'd' {
  try {
    const q = new URLSearchParams(window.location.search).get('menu');
    if (q === 'a' || q === 'b' || q === 'c' || q === 'd') window.sessionStorage.setItem('protoMenu', q);
    const v = window.sessionStorage.getItem('protoMenu');
    // the owner's pick (2026-11-28) is d; a, b and c stay one URL away for comparison
    return v === 'a' || v === 'b' || v === 'c' ? v : 'd';
  } catch {
    return 'd';
  }
}

/**
 * PROTOTYPE (owner 2026-11-28, "look at Your plan the same way"): `?plans=a` today's Plans page, `?plans=b` the shorter page (default, his pick):
 * compact cards, the shared rules said once, your plan first, the table on wide screens only, compact payment rows.
 */
export function readPlansLook(): 'a' | 'b' {
  try {
    const q = new URLSearchParams(window.location.search).get('plans');
    if (q === 'a' || q === 'b') window.sessionStorage.setItem('protoPlans', q);
    // the owner picked b (2026-11-28); `?plans=a` still shows today's page
    return window.sessionStorage.getItem('protoPlans') === 'a' ? 'a' : 'b';
  } catch {
    return 'b';
  }
}

/** PROTOTYPE (owner 2026-11-28): the open rewards card with fewer words, two looks to choose from: `?rewards=a` today's card trimmed, `?rewards=b` the four prize rings in a row (default, owner 2026-11-29). */
export function readRewardsLook(): 'trim' | 'rings' {
  try {
    const q = new URLSearchParams(window.location.search).get('rewards');
    if (q === 'a' || q === 'b') window.sessionStorage.setItem('protoRewards', q);
    return window.sessionStorage.getItem('protoRewards') === 'a' ? 'trim' : 'rings';
  } catch {
    return 'rings';
  }
}

export function readDiagnoseProto(): DiagnoseProto {
  try {
    const q = new URLSearchParams(window.location.search).get('proto');
    if (q === 'a' || q === 'b') {
      window.sessionStorage.setItem('diagnoseProto', q);
      return q;
    }
    if (q === 'off') {
      // remembered for the tab, so the local default below does not bring the new design back
      window.sessionStorage.setItem('diagnoseProto', 'off');
      return null;
    }
    const s = window.sessionStorage.getItem('diagnoseProto');
    if (s === 'a' || s === 'b') return s;
    if (s === 'off') return null;
    // the new design is the default for everyone, even when storage is blocked (owner 2026-11-28); `?proto=off` still shows the old screens.
    // VITE_PROTO_DEFAULT can pick another default for a build or a machine ('a', 'b' or 'off'); the test runner sets 'off' so the old screens' tests keep guarding them.
    return protoDefault();
  } catch {
    return protoDefault();
  }
}

function protoDefault(): DiagnoseProto {
  const d = (import.meta.env as Record<string, string | undefined>).VITE_PROTO_DEFAULT;
  return d === 'a' || d === 'b' ? d : d === 'off' ? null : 'b';
}

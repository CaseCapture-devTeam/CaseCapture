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

export function readDiagnoseProto(): DiagnoseProto {
  try {
    const q = new URLSearchParams(window.location.search).get('proto');
    if (q === 'a' || q === 'b') {
      window.sessionStorage.setItem('diagnoseProto', q);
      return q;
    }
    if (q === 'off') {
      window.sessionStorage.removeItem('diagnoseProto');
      return null;
    }
    const s = window.sessionStorage.getItem('diagnoseProto');
    return s === 'a' || s === 'b' ? s : null;
  } catch {
    return null;
  }
}

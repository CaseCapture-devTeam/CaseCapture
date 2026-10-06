import { useEffect, useRef, useState } from 'react';
import { DENTIST_SEARCH_MIN, type DentistMatch } from '@casecapture/shared';
import { useSession } from '@/features/auth/session';
import { searchDentists } from './api';

/** How long the typing has to pause before the colleagues are looked up. */
export const SEARCH_DEBOUNCE_MS = 300;

/**
 * - `off`: nothing to look up (fewer than 2 characters, or not signed in).
 * - `offline`: signed in but the device or the server cannot be reached; the name stays plain text.
 * - `waiting`: typing, the pause is not over yet.
 * - `loading` / `ready` / `error`: the lookup is running / answered (possibly with nobody) / failed.
 */
export type DentistSearchStatus = 'off' | 'offline' | 'waiting' | 'loading' | 'ready' | 'error';

export interface DentistSearch {
  status: DentistSearchStatus;
  items: DentistMatch[];
}

const deviceOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;

/**
 * Colleagues whose name contains `text`, from the server: debounced 300 ms, at least 2 characters, only while signed in and online. An answer to an
 * older text is thrown away (typing on never shows the answer to a previous word). Offline, an error or nobody found all leave the field as plain
 * text: the caller only decides whether to show a list.
 */
export function useDentistSearch(text: string): DentistSearch {
  const signedIn = useSession((s) => s.status === 'signedIn');
  const sessionOnline = useSession((s) => s.online);
  const [state, setState] = useState<DentistSearch>({ status: 'off', items: [] });
  const ticket = useRef(0);
  const q = text.trim();
  const eligible = signedIn && q.length >= DENTIST_SEARCH_MIN;
  const online = sessionOnline && deviceOnline();

  useEffect(() => {
    const mine = ++ticket.current;
    if (!eligible) {
      setState((s) => (s.status === 'off' && s.items.length === 0 ? s : { status: 'off', items: [] }));
      return;
    }
    if (!online) {
      setState({ status: 'offline', items: [] });
      return;
    }
    setState((s) => ({ status: 'waiting', items: s.items }));
    const timer = setTimeout(() => {
      // The device may have gone offline while the dentist was typing.
      if (!deviceOnline()) {
        setState({ status: 'offline', items: [] });
        return;
      }
      setState((s) => ({ status: 'loading', items: s.items }));
      searchDentists(q).then(
        (items) => {
          if (ticket.current === mine) setState({ status: 'ready', items });
        },
        () => {
          if (ticket.current === mine) setState({ status: 'error', items: [] });
        },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [eligible, online, q]);

  return state;
}

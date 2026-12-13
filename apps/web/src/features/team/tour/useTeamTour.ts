import { useCallback, useEffect, useRef, useState } from 'react';
import type { Prefs } from '@casecapture/shared';
import { readKvPref, subscribeKvPref } from '@/features/prefs/kvPref';
import { setAccountPref } from '@/features/prefs/accountPref';
import { usePrefsSettled } from '@/features/prefs/sync';
import type { TourCloseReason } from './TeamTour';
import type { TourRole } from './steps';

type TeamTourPref = Prefs['teamTour'];
/** A lead and a colleague see two different tours, each once per account. */
export type TourKind = keyof TeamTourPref;
export const tourKindOf = (role: TourRole): TourKind => (role === 'lead' ? 'lead' : 'colleague');

/** Is another dialog open right now (a question, a payment, the welcome questions ...)? The tour never opens on top of one. */
const anotherDialogOpen = (): boolean => typeof document !== 'undefined' && document.querySelector('[role="dialog"], [role="alertdialog"]') !== null;

/** How often a tour waiting for another dialog to close looks again. */
export const TOUR_CHECK_EVERY_MS = 500;

export interface UseTeamTourArgs {
  /** The viewer's role on this case, or null/undefined while it is not known. */
  role: TourRole | null | undefined;
  /** The page shows the built-in sample case: never opens by itself, and does not note anything. */
  sample: boolean;
  /** The page's data is loaded and the page is showing (not a spinner or an error). */
  ready: boolean;
}

/**
 * When the quick tour opens and what is remembered. It opens by itself the first time this dentist, in that kind of role (lead, or colleague =
 * contributor or viewer), sees a real shared case: only once the page is ready, the account's preferences have been pulled (so a tour already seen
 * on another device never flashes) and no other dialog is open. Finishing or skipping it notes the time in the synced account preference
 * `teamTour`. `start()` opens it again whenever asked ("How this page works").
 */
export function useTeamTour({ role, sample, ready }: UseTeamTourArgs): { open: boolean; start: () => void; close: (reason: TourCloseReason) => void } {
  const prefsSettled = usePrefsSettled((s) => s.settled);
  const [stored, setStored] = useState<{ loaded: boolean; value: TeamTourPref | undefined }>({ loaded: false, value: undefined });
  const [open, setOpen] = useState(false);
  // The tour kinds that already opened by themselves in this visit: closing it can never bring it back, even if the note could not be saved.
  const autoOpened = useRef(new Set<TourKind>());
  const roleRef = useRef(role);
  roleRef.current = role;
  const sampleRef = useRef(sample);
  sampleRef.current = sample;

  useEffect(() => {
    let live = true;
    const read = () =>
      void readKvPref('teamTour').then((value) => {
        if (live) setStored({ loaded: true, value });
      });
    read();
    const stop = subscribeKvPref((k) => (k === 'teamTour' || k === '*') && read());
    return () => {
      live = false;
      stop();
    };
  }, []);

  const kind = role ? tourKindOf(role) : null;
  const seen = kind ? stored.value?.[kind] !== undefined : false;
  const eligible = !!kind && ready && !sample && prefsSettled && stored.loaded && !seen && !autoOpened.current.has(kind);
  useEffect(() => {
    if (!eligible || open || !kind) return;
    let cancelled = false;
    // Looks once: true = nothing more to do (opened, or found out that it was seen), false = try again a little later.
    const tryOpen = async (): Promise<boolean> => {
      if (anotherDialogOpen()) return false;
      // The account's answer may have landed a moment ago: read the note fresh before opening, so a tour seen elsewhere never flashes.
      const fresh = await readKvPref('teamTour');
      if (cancelled) return true;
      if (fresh?.[kind] !== undefined) {
        setStored({ loaded: true, value: fresh });
        return true;
      }
      if (anotherDialogOpen()) return false;
      autoOpened.current.add(kind);
      setOpen(true);
      return true;
    };
    let id: ReturnType<typeof setInterval> | undefined;
    void tryOpen().then((done) => {
      if (done || cancelled) return;
      id = setInterval(() => void tryOpen().then((d) => d && id !== undefined && clearInterval(id)), TOUR_CHECK_EVERY_MS);
    });
    return () => {
      cancelled = true;
      if (id !== undefined) clearInterval(id);
    };
  }, [eligible, open, kind]);

  const start = useCallback(() => {
    if (roleRef.current) setOpen(true);
  }, []);

  const close = useCallback((_reason: TourCloseReason) => {
    setOpen(false);
    const r = roleRef.current;
    if (!r || sampleRef.current) return;
    const k = tourKindOf(r);
    // Read the stored note again just before writing: the other kind may have been noted by another tab or device a moment ago.
    void readKvPref('teamTour')
      .then((current) => {
        if (current?.[k] !== undefined) return; // the first time it was seen stays the time of record
        const now = new Date().toISOString();
        const colleague = k === 'colleague' ? now : current?.colleague;
        const lead = k === 'lead' ? now : current?.lead;
        return setAccountPref('teamTour', { ...(colleague !== undefined ? { colleague } : {}), ...(lead !== undefined ? { lead } : {}) });
      })
      .catch(() => undefined);
  }, []);

  return { open, start, close };
}

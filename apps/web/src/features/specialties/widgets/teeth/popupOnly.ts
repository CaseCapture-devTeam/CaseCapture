/**
 * "Only the pop-up": a planning chart that shows NOTHING but its treatment pop-up. Used by Plan → "Choose another treatment": the problem's teeth were chosen
 * in Diagnose already, so the dentist only picks the treatment; the chart itself is not shown (the host keeps it out of sight) and the pop-up is the bottom
 * sheet on every screen, on exactly those teeth (no arrows to other teeth, no "Add teeth"). The host is told when the pop-up closes, to put the chart away.
 */
import { createContext, useContext } from 'react';

export interface PopupOnly {
  /** The pop-up closed (Done, Escape, the close button or a tap outside). */
  onClosed: () => void;
}

export const PopupOnlyContext = createContext<PopupOnly | null>(null);

export const usePopupOnly = (): PopupOnly | null => useContext(PopupOnlyContext);

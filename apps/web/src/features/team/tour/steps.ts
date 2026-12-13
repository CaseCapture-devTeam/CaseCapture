import { Activity, Camera, CircleCheckBig, Eye, History, ListChecks, MessageSquare, Route, UserPlus, Users, type LucideIcon } from 'lucide-react';

/** Who is looking at the page: the lead of the case, or a colleague who may edit some stages, or one who can only follow. */
export type TourRole = 'lead' | 'contributor' | 'viewer';
/** The tabs of the shared-case page (the page switches to one when the tour asks). */
export type TourTab = 'overview' | 'diagnose' | 'plan' | 'track' | 'activity';

/** The `data-tour` names the page puts on real elements; the tour points at these. */
export type TourAnchor =
  | 'photo-bar'
  | 'tabs'
  | 'tab-overview'
  | 'tab-diagnose'
  | 'tab-plan'
  | 'tab-track'
  | 'tab-activity'
  | 'my-stage'
  | 'add-photo'
  | 'comments'
  | 'suggest'
  | 'charts'
  | 'waiting'
  | 'manage'
  | 'help';

/** Spread onto a real element to make it a place the tour can point at: `<button {...tourAnchor('manage')}>`. */
export const tourAnchor = (name: TourAnchor): { 'data-tour': TourAnchor } => ({ 'data-tour': name });

export interface TourStep {
  /** Looked up under `teamTour.step.<id>.title / .body`. */
  id: 'photoBar' | 'tabs' | 'myStage' | 'addPhoto' | 'comments' | 'suggest' | 'charts' | 'activity' | 'help' | 'manage' | 'waiting' | 'leadTrack';
  anchor: TourAnchor;
  /** The tab the page must show first (the tour asks the page to switch, then waits for the anchor). */
  tab?: TourTab;
  /** The words need the lead's name. */
  usesLead?: boolean;
}

/** The pointing steps, in order, per role. A step whose anchor is not on the page is skipped. */
export const TOUR_STEPS: Record<TourRole, readonly TourStep[]> = {
  contributor: [
    { id: 'photoBar', anchor: 'photo-bar' },
    { id: 'tabs', anchor: 'tabs' },
    { id: 'myStage', anchor: 'my-stage', tab: 'overview' },
    { id: 'addPhoto', anchor: 'add-photo', tab: 'track', usesLead: true },
    { id: 'comments', anchor: 'comments', tab: 'track' },
    { id: 'suggest', anchor: 'suggest', tab: 'track', usesLead: true },
    { id: 'activity', anchor: 'tab-activity', tab: 'activity' },
    { id: 'help', anchor: 'help' },
  ],
  viewer: [
    { id: 'photoBar', anchor: 'photo-bar' },
    { id: 'tabs', anchor: 'tabs' },
    { id: 'activity', anchor: 'tab-activity', tab: 'activity' },
    { id: 'help', anchor: 'help' },
  ],
  lead: [
    { id: 'manage', anchor: 'manage' },
    { id: 'waiting', anchor: 'waiting', tab: 'overview' },
    { id: 'tabs', anchor: 'tabs' },
    { id: 'leadTrack', anchor: 'tab-track', tab: 'track' },
    { id: 'activity', anchor: 'tab-activity', tab: 'activity' },
    { id: 'help', anchor: 'help' },
  ],
};

/** The extra step of a colleague the lead allowed to edit the tooth charts: it points at the findings tooth chart on the Diagnose tab. */
const CHARTS_STEP: TourStep = { id: 'charts', anchor: 'charts', tab: 'diagnose', usesLead: true };

/** The steps of a role. A colleague who may edit the tooth charts gets the "Add to the tooth charts" step after "Suggest a change"; nobody else does. */
export function tourStepsFor(role: TourRole, opts: { charts?: boolean } = {}): readonly TourStep[] {
  const base = TOUR_STEPS[role];
  if (role !== 'contributor' || !opts.charts) return base;
  const at = base.findIndex((s) => s.id === 'suggest');
  return at < 0 ? base : [...base.slice(0, at + 1), CHARTS_STEP, ...base.slice(at + 1)];
}

export interface WelcomePoint {
  /** Looked up under `teamTour.point.<id>.title / .body`. */
  id: 'see' | 'stage' | 'photo' | 'comment' | 'progress' | 'activity' | 'invite' | 'decide' | 'together' | 'follow';
  icon: LucideIcon;
}

/** The points of the welcome pop-up, per role. */
export const WELCOME_POINTS: Record<TourRole, readonly WelcomePoint[]> = {
  contributor: [
    { id: 'see', icon: Eye },
    { id: 'stage', icon: ListChecks },
    { id: 'photo', icon: Camera },
    { id: 'comment', icon: MessageSquare },
  ],
  viewer: [
    { id: 'see', icon: Eye },
    { id: 'progress', icon: Route },
    { id: 'activity', icon: History },
  ],
  lead: [
    { id: 'invite', icon: UserPlus },
    { id: 'decide', icon: CircleCheckBig },
    { id: 'together', icon: Users },
    { id: 'follow', icon: Activity },
  ],
};

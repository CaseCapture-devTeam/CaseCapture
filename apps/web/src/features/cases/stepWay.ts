import { rootOf } from '@casecapture/shared';

/**
 * How teeth chosen together for one treatment become steps: ONE step for all of them, or ONE step per tooth. It is the dentist's choice every time; this file only says
 * what is offered first. Work that is done tooth by tooth (and so over several visits) is offered per tooth; work done on an area at once is offered for all.
 *
 * Chosen by the root of the option (the part before the first dot), so "Crown · zirconia" follows "Crown". A root the table does not know (a dentist's own item, "Other")
 * is area work: nothing is split unless he asks.
 */
export type StepWay = 'all' | 'each';

export const WAY_BY_ROOT: Readonly<Record<string, StepWay>> = {
  // tooth by tooth: each tooth is its own visit (or several)
  restoration: 'each',
  rct: 'each',
  retreatment: 'each',
  postCore: 'each',
  crown: 'each',
  onlay: 'each',
  veneer: 'each',
  extraction: 'each',
  implant: 'each',
  pulpotomy: 'each',
  ssc: 'each',
  sealant: 'each',
  rootResection: 'each',
  exposure: 'each',
  lesionSurgery: 'each',
  replant: 'each',
  // an area at once: one job for the whole set
  scaling: 'all',
  whitening: 'all',
  perioSurgery: 'all',
  orthoMove: 'all',
  observe: 'all',
  bridgeAbutment: 'all',
  bridgePontic: 'all',
  denture: 'all',
  spaceMaintainer: 'all',
  splint: 'all',
  occlusalAdjust: 'all',
  fluoride: 'all',
  recontour: 'all',
  other: 'all',
};

/** What the app offers first for this option when the dentist has not chosen for its root yet. */
export const smartWay = (item: string): StepWay => WAY_BY_ROOT[rootOf(item)] ?? 'all';

/** What is offered first: the way the dentist last chose for this option's root, else the smart one. `taught` is keyed by root. */
export const offeredWay = (item: string, taught: Readonly<Record<string, StepWay>>): StepWay => taught[rootOf(item)] ?? smartWay(item);

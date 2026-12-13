/**
 * Which numbers of the cephalometric analysis another tool of the case takes as its own reading. ONE table, so a reading of the tracing report
 * is never dropped silently: every key the report reader keeps is either a field of the ceph tool or has a line here (a test checks it).
 * The dentist's own typed value in the other tool always wins; until he types one, the ceph number is shown softly, marked "From ceph".
 */
import { both, type NumberDerive } from './schema';

export interface CephNumberLink {
  /** The key of the ceph tool's field. */
  ceph: string;
  /** The tool and the field that read it. */
  tool: string;
  field: string;
}

export const CEPH_NUMBER_LINKS: readonly CephNumberLink[] = [
  { ceph: 'overjet', tool: 'orthoAnalysis', field: 'overjet' },
  { ceph: 'overbite', tool: 'orthoAnalysis', field: 'overbite' },
];

/** The `derive` of a number field that copies the ceph number `cephKey`. */
export const CEPH_NUMBER = (cephKey: string): NumberDerive => ({
  from: { tool: 'ceph', label: both('ceph', 'السيفالومتري') },
  input: { tool: 'ceph', key: cephKey, type: 'number', optional: true },
});

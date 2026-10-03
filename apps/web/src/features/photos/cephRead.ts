/** Stub while the pipeline is being rebuilt: the final implementation replaces this file. */
import type { ReadDoc } from '../reader/types';
import { mergeCephParses, type CephParse } from './cephParse';
import type { CephReader, CephReadOptions, CephSurvey } from './ceph/types';

export type { CephReader, CephReadOptions, CephSurvey, CephProgress, CephStep } from './ceph/types';

export class CephReadCancelled extends Error {
  constructor() {
    super('cancelled');
    this.name = 'CephReadCancelled';
  }
}

export const defaultCephReader: CephReader = {
  async open(): Promise<ReadDoc> {
    throw new Error('not implemented');
  },
  async survey(): Promise<CephSurvey> {
    return { box: null, skew: 0 };
  },
  async read(_doc: ReadDoc, options: CephReadOptions = {}): Promise<CephParse> {
    return mergeCephParses(options.previous, { readings: [], found: 0, total: 0 });
  },
  close() {},
};

import Dexie, { type EntityTable } from 'dexie';
import type { ClinicType, Governorate, Role } from '@casecapture/shared';

/**
 * Small device-wide record of who has signed in on this device. It is NOT patient data and is never tied to a
 * single dentist's database: it is what lets the app open straight away — even offline — for the last account.
 */
export interface DeviceAccount {
  userId: string;
  name: string;
  email: string;
  phone: string;
  role: Role;
  emailVerified: boolean;
  /** "About your practice" answers, so the app knows offline whether to ask them. */
  governorate?: Governorate | null;
  city?: string | null;
  mainSpecialty?: string | null;
  clinicType?: ClinicType | null;
  marketingOptIn?: boolean;
  /** The account backs up to Google Drive (hint from the server): when it was last confirmed (ISO) and which Google e-mail. */
  driveConnectedAt?: string | null;
  driveAccountHint?: string | null;
  /** Signed licence card (JWT). `null` after a "keep my data" log-out: the data stays, the licence goes. */
  licenceToken: string | null;
  /** Newest server clock this device has seen (ms epoch) — used to catch a clock set backwards. */
  lastServerTime: number;
  lastSignedInAt: number;
  /** Whether this account should be offered again on the login screen after sign-out. */
  rememberMe?: boolean;
}

interface MetaKV {
  key: string;
  value: unknown;
}

/** The storage operations the sign-in logic needs — an interface so tests can use an in-memory version. */
export interface MetaStore {
  getCurrentUserId(): Promise<string | null>;
  setCurrentUserId(userId: string | null): Promise<void>;
  getAccount(userId: string): Promise<DeviceAccount | undefined>;
  putAccount(account: DeviceAccount): Promise<void>;
  deleteAccount(userId: string): Promise<void>;
  /** The account that signed in most recently on this device (kept after sign-out), to pre-fill the login form. */
  lastAccount?(): Promise<DeviceAccount | undefined>;
  kvGet<T>(key: string): Promise<T | undefined>;
  kvSet(key: string, value: unknown): Promise<void>;
}

class MetaDB extends Dexie {
  accounts!: EntityTable<DeviceAccount, 'userId'>;
  kv!: EntityTable<MetaKV, 'key'>;

  constructor() {
    super('casecapture_meta');
    this.version(1).stores({ accounts: 'userId', kv: 'key' });
  }
}

let meta: MetaDB | null = null;
const open = () => (meta ??= new MetaDB());

export const metaStore: MetaStore = {
  async getCurrentUserId() {
    const row = await open().kv.get('currentUserId');
    return typeof row?.value === 'string' ? row.value : null;
  },
  async setCurrentUserId(userId) {
    if (userId) await open().kv.put({ key: 'currentUserId', value: userId });
    else await open().kv.delete('currentUserId');
  },
  getAccount: (userId) => open().accounts.get(userId),
  async putAccount(account) {
    await open().accounts.put(account);
  },
  async deleteAccount(userId) {
    await open().accounts.delete(userId);
  },
  async lastAccount() {
    const all = await open().accounts.toArray();
    return all.filter((a) => a.rememberMe !== false).sort((a, b) => b.lastSignedInAt - a.lastSignedInAt)[0];
  },
  async kvGet<T>(key: string) {
    const row = await open().kv.get(key);
    return row?.value as T | undefined;
  },
  async kvSet(key, value) {
    await open().kv.put({ key, value });
  },
};

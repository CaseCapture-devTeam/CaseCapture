import { metaStore, type MetaStore } from '@/storage/metaDb';

const KEY = 'deviceId';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const pending = new WeakMap<object, Promise<string>>();

/**
 * A random id for this browser/device, created once and kept in the device-wide store (not in any dentist's
 * database). It tells the server which device an event came from — it identifies no person.
 */
export function getDeviceId(meta: Pick<MetaStore, 'kvGet' | 'kvSet'> = metaStore): Promise<string> {
  let p = pending.get(meta);
  if (!p) {
    p = (async () => {
      const existing = await meta.kvGet<string>(KEY);
      if (typeof existing === 'string' && UUID.test(existing)) return existing;
      const id = crypto.randomUUID();
      await meta.kvSet(KEY, id);
      return id;
    })();
    pending.set(meta, p);
    p.catch(() => pending.delete(meta));
  }
  return p;
}

import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';

const here = dirname(fileURLToPath(import.meta.url));
const dbFile = resolve(here, '../../..', process.env.BETA_STATE_DIR ?? 'e2e/.generated/beta', 'beta.db');

/** Only for the throw-away local database of this test stack: run one SQL statement. */
export async function localSql(sql: string, args: (string | number | null)[] = []) {
  const client = createClient({ url: `file:${dbFile.split(String.fromCharCode(92)).join('/')}` });
  try {
    await client.execute('PRAGMA busy_timeout = 5000');
    return await client.execute({ sql, args });
  } finally {
    client.close();
  }
}

/** Give a dentist N finished (exported) cases without making them: the count the public portfolio and the loyalty levels read. */
export async function seedExports(email: string, n: number): Promise<void> {
  const user = await localSql('select id from users where email = ?', [email.toLowerCase()]);
  const userId = String(user.rows[0]?.id);
  if (!userId || userId === 'undefined') throw new Error(`no such account ${email}`);
  // one batch (one short write): the server writes to the same file, and a long series of small writes makes it answer "database is locked"
  const client = createClient({ url: `file:${dbFile.split(String.fromCharCode(92)).join('/')}` });
  try {
    await client.execute('PRAGMA busy_timeout = 10000');
    await client.batch(
      Array.from({ length: n }, () => ({
        sql: "insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, overage, cycle, charged, kind) values (?, ?, ?, ?, 'trial', ?, 0, 1, 0, 'export')",
        args: [randomUUID(), userId, randomUUID(), randomUUID(), Date.now()],
      })),
      'write',
    );
  } finally {
    client.close();
  }
}

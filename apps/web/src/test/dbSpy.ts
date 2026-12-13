import type { Dexie, DBCore } from 'dexie';

/**
 * Counts what a test's code asks of the database, at the one doorway every request goes through (a Dexie middleware): how many ROWS WITH THEIR VALUES were read from each table
 * (key-only reads and counts are free), how many writes each table took, and which index each query used. Used to prove that a step does not open picture rows.
 */
export interface DbStats {
  rows: Record<string, number>;
  writes: Record<string, number>;
  /** `table:index` of every query (`:keys` added for a key-only query, `:cursor` for a cursor), in order; the index is empty for the primary key. */
  queries: string[];
  reset(): void;
}

export async function spyOnDb(db: Dexie): Promise<DbStats> {
  const stats: DbStats = {
    rows: {},
    writes: {},
    queries: [],
    reset() {
      stats.rows = {};
      stats.writes = {};
      stats.queries = [];
    },
  };
  const add = (table: string, n: number) => void (stats.rows[table] = (stats.rows[table] ?? 0) + n);
  db.close();
  db.use({
    stack: 'dbcore',
    name: `spy-${Math.random()}`,
    create(down: DBCore): DBCore {
      return {
        ...down,
        table(name: string) {
          const t = down.table(name);
          return {
            ...t,
            get: async (req) => {
              const r = await t.get(req);
              if (r !== undefined) add(name, 1);
              return r;
            },
            getMany: async (req) => {
              const r = await t.getMany(req);
              add(name, r.filter((x) => x !== undefined).length);
              return r;
            },
            query: async (req) => {
              stats.queries.push(`${name}:${req.query.index.name ?? ''}${req.values === false ? ':keys' : ''}`);
              const r = await t.query(req);
              if (req.values !== false) add(name, r.result.length);
              return r;
            },
            openCursor: async (req) => {
              stats.queries.push(`${name}:${req.query.index.name ?? ''}:cursor`);
              const c = await t.openCursor(req);
              if (!c || req.values === false) return c;
              const start = c.start.bind(c);
              c.start = (onNext) =>
                start(() => {
                  add(name, 1);
                  onNext();
                });
              return c;
            },
            mutate: async (req) => {
              stats.writes[name] = (stats.writes[name] ?? 0) + 1;
              return t.mutate(req);
            },
          };
        },
      };
    },
  });
  await db.open();
  return stats;
}

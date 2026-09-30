import { defineConfig } from 'drizzle-kit';

// SQLite dialect: the same generated SQL runs on Cloudflare D1 (`wrangler d1 migrations apply`) and on a plain
// SQLite file (`npm run db:migrate`). drizzle-kit only reads the schema for `generate`; it never opens a database.
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/db/schema.ts',
  out: './drizzle',
});

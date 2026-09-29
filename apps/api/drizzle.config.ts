import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  // drizzle-kit only needs this to know the target dialect for `generate`;
  // it does not connect to a database for that command.
  dbCredentials: { url: process.env.DATABASE_URL ?? 'postgres://localhost:5432/casecapture' },
});

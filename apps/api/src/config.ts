import { z } from 'zod';

const jsonJwk = () =>
  z
    .string()
    .optional()
    .transform((value, ctx) => {
      if (!value) return undefined;
      try {
        return JSON.parse(value) as Record<string, unknown>;
      } catch {
        ctx.addIssue({ code: 'custom', message: 'must be a JSON-encoded JWK' });
        return z.NEVER;
      }
    });

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    // Our own variable on purpose: generic PORT is often set by dev tools/hosts for the web app.
    API_PORT: z.coerce.number().int().positive().default(8787),
    // A SQLite file ("file:./.data/dev.db", the default) or ":memory:". On Cloudflare the database is the D1 binding instead.
    // A SQLite file ("file:./.data/dev.db" by default) or ":memory:". On Cloudflare the database is the D1 binding instead.
    DATABASE_URL: z.string().optional(),
    WEB_ORIGIN: z.string().default('http://localhost:5173'),
    APP_URL: z.string().default('http://localhost:5173'),
    ACCESS_TOKEN_SECRET: z.string().optional(),
    LICENCE_PRIVATE_JWK: jsonJwk(),
    LICENCE_PUBLIC_JWK: jsonJwk(),
    ADMIN_EMAIL: z.string().optional(),
    // Google Drive backup (optional: without both, the feature is hidden in the app). The id is public, the secret never leaves the server.
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    RESEND_API_KEY: z.string().optional(),
    // The AI vision reader of payment screenshots (Anthropic). A secret: read here only, never logged. Without it that reader is off (`no_key`).
    ANTHROPIC_API_KEY: z.string().optional(),
    // Where receipt uploads are stored while we use the local-folder FileStorage (deployment branch swaps in R2).
    UPLOAD_DIR: z.string().default('./.data/uploads'),
    MAIL_FROM: z.string().default('CaseCapture <no-reply@casecapture.app>'),
    // The id of this deployment ("<git sha>-<time>"), set by scripts/deploy.mjs through `wrangler deploy --var BUILD_ID:...`. The pulse hands it to every
    // open app, so an app built from another deployment knows a newer version is out. 'dev' on a developer machine.
    BUILD_ID: z.string().trim().min(1).max(80).default('dev'),
    // The usage meter (what each dentist costs us, see services/meter.ts): on unless set to "false" or "0". The tests build their own settings and switch it off.
    METER_ENABLED: z
      .string()
      .optional()
      .transform((value) => !(value === 'false' || value === '0')),
    // Development/test only: lets staff log in without two-step login. Always ignored (false) in production.
    DEV_SKIP_STAFF_MFA: z
      .string()
      .optional()
      .transform((value) => value === 'true' || value === '1'),
    // Cloudflare D1 calls allowed per Worker invocation (free plan: 50; paid plan: 1000). Defaults leave headroom for meter/outbox work.
    D1_QUERY_BUDGET: z.coerce.number().int().positive().optional(),
    // off = never block; observe = record over-budget requests; enforce = reject with 503 capacity_exceeded.
    D1_BUDGET_MODE: z.enum(['off', 'observe', 'enforce']).optional(),
  })
  .transform((env, ctx) => {
    const accessTokenSecret = env.ACCESS_TOKEN_SECRET;
    const knownWeakSecrets = [
      'dev-only-access-token-secret-change-me',
      'replace-with-a-random-secret-of-at-least-32-characters',
      'test-access-token-secret',
      'beta-dev-access-token-secret',
      'access-token-secret',
    ];
    const isWeakSecret =
      !accessTokenSecret ||
      accessTokenSecret.length < 32 ||
      knownWeakSecrets.some((weak) => accessTokenSecret.includes(weak)) ||
      new Set(accessTokenSecret).size < 12;
    if (isWeakSecret) {
      ctx.addIssue({
        code: 'custom',
        message:
          'ACCESS_TOKEN_SECRET is required in all environments, must be at least 32 characters, cannot be a known placeholder, and must have sufficient entropy',
      });
      return z.NEVER;
    }
    const { API_PORT, ...rest } = env;
    const d1QueryBudget = env.D1_QUERY_BUDGET ?? (env.NODE_ENV === 'production' ? 45 : 1000);
    const d1BudgetMode = env.D1_BUDGET_MODE ?? 'observe';
    return {
      ...rest,
      PORT: API_PORT,
      ACCESS_TOKEN_SECRET: accessTokenSecret,
      DEV_SKIP_STAFF_MFA: env.NODE_ENV === 'production' ? false : env.DEV_SKIP_STAFF_MFA,
      D1_QUERY_BUDGET: d1QueryBudget,
      D1_BUDGET_MODE: d1BudgetMode,
    };
  });

export type Config = z.infer<typeof envSchema>;

let cached: Config | undefined;

/** Parse and validate settings from any string map (Workers pass their `env` bindings here). No caching. */
export function parseConfig(env: Record<string, unknown>): Config {
  return envSchema.parse(env);
}

/** Parse and validate process.env (Node). Cached after the first call. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  if (cached) return cached;
  cached = envSchema.parse(env);
  return cached;
}

/** For tests: force a fresh parse next time loadConfig() is called. */
export function resetConfigCache(): void {
  cached = undefined;
}

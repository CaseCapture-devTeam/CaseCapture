import { Hono } from 'hono';
import { chargeRequestSchema, NO_ALLOWANCE_FIELD, type ChargeResponse } from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { ApiError, sendError } from '../lib/errors.js';
import { requireAuth, getAuth } from '../lib/authMiddleware.js';
import { issueLicence } from '../lib/licence.js';
import { createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { findUserById } from '../services/users.js';
import { chargeOnline } from '../services/onlineCharge.js';
import { getRegistrationSettings } from '../services/consoleSettings.js';
import { traceOp } from '../lib/tracing.js';

export const CHARGES_RATE_LIMIT_PER_MINUTE = 30;

/**
 * POST /v1/charges: the server authorises a new case (a new charge cycle) while the device is online. See `chargeOnline`.
 * 200 = charged now or already charged (`alreadyCharged`); 402 `no_allowance` = nothing covers it (never an overage).
 * It always acts on the signed-in account: there is no way to name another dentist.
 */
export function createChargesRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, config, now } = deps;
  const limiter = createRateLimiter({ windowMs: 60 * 1000, max: CHARGES_RATE_LIMIT_PER_MINUTE });

  app.use('/charges', requireAuth(config));
  app.use('/charges', rateLimitMiddleware(limiter, now, (c) => `charges:${getAuth(c).userId}`));

  app.post('/charges', async (c) => {
    return traceOp(c, 'charge', async () => {
      c.header('Cache-Control', 'private, no-store');
      const { userId } = getAuth(c);

      let raw: unknown;
      try {
        raw = await c.req.json();
      } catch {
        throw new ApiError(422, 'invalid_json', 'The request body must be valid JSON.');
      }
      const parsed = chargeRequestSchema.safeParse(raw);
      if (!parsed.success) {
        const fields = parsed.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code }));
        return sendError(c, 422, 'validation_failed', 'The request is invalid.', fields);
      }

      const user = await findUserById(db, userId);
      if (!user) return sendError(c, 401, 'unauthorized', 'Account no longer exists.');
      if (user.status === 'suspended') return sendError(c, 403, 'account_suspended', 'This account has been suspended.');
      if (!user.emailVerifiedAt && (await getRegistrationSettings(db)).emailVerificationRequired) {
        return sendError(c, 403, 'email_unverified', 'Please verify your email address to continue.');
      }

      // The live clock itself (not one reading of it): an attempt that has to start again reads it again.
      const result = await chargeOnline(db, userId, parsed.data, now);
      if (!result.ok) {
        return sendError(c, 402, 'no_allowance', 'No case or credit is left to cover this case.', [
          { path: NO_ALLOWANCE_FIELD.reason, code: result.reason },
          { path: NO_ALLOWANCE_FIELD.canTopUp, code: result.canTopUp ? 'true' : 'false' },
        ]);
      }
      // At the moment the charge ended at: when it started a paid renewal, the card shows that renewal's fresh allowance.
      const licence = await issueLicence(config, db, { id: user.id, name: user.name }, Math.max(now(), result.asOf));
      const body: ChargeResponse = {
        source: result.source,
        charged: result.charged,
        alreadyCharged: result.alreadyCharged,
        cycle: result.cycle,
        reason: result.reason,
        chargedAt: result.chargedAt,
        licence,
        ...(result.freePagesLeft !== undefined ? { freePagesLeft: result.freePagesLeft } : {}),
        ...(result.freeTeamCasesLeft !== undefined ? { freeTeamCasesLeft: result.freeTeamCasesLeft } : {}),
        ...(result.freeVideosLeft !== undefined ? { freeVideosLeft: result.freeVideosLeft } : {}),
      };
      return c.json(body, 200);
    });
  });

  return app;
}

import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { registerSchema, loginSchema, forgotSchema, resetSchema, verifyEmailSchema, isEmail, normalizePhone } from '@casecapture/shared';
import type { AppDeps } from '../app.js';
import { parseJsonBody } from '../lib/validate.js';
import { ApiError, sendError } from '../lib/errors.js';
import { createRateLimiter, rateLimitMiddleware, clientIp } from '../lib/rateLimit.js';
import { hashPassword, verifyPassword, getDummyHash } from '../lib/password.js';
import { signAccessToken } from '../lib/tokens.js';
import { issueLicence } from '../lib/licence.js';
import { requireAuth, getAuth } from '../lib/authMiddleware.js';
import {
  createUser,
  findUserByEmail,
  findUserByPhone,
  findUserById,
  toUserDto,
  touchLastLogin,
  setPasswordHash,
  markEmailVerified,
  type UserRow,
} from '../services/users.js';
import { createSessionFamily, rotateSession, revokeSessionByToken, revokeAllForUser, REFRESH_COOKIE_NAME } from '../services/sessions.js';
import { createPasswordReset, consumePasswordReset } from '../services/passwordResets.js';
import { createEmailVerification, consumeEmailVerification } from '../services/emailVerifications.js';
import { linkEmail } from '../services/mailer.js';

const REFRESH_COOKIE_PATH = '/v1/auth';
const REFRESH_COOKIE_MAX_AGE_S = 30 * 24 * 60 * 60;

export function createAuthRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, config, mailer, now } = deps;

  const loginLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 10 });
  const registerLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 5 });
  const forgotLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 5 });

  function setRefreshCookie(c: Context, token: string) {
    setCookie(c, REFRESH_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'Lax',
      path: REFRESH_COOKIE_PATH,
      secure: config.NODE_ENV === 'production',
      maxAge: REFRESH_COOKIE_MAX_AGE_S,
    });
  }

  async function issueAuthPayload(user: UserRow) {
    const accessToken = await signAccessToken(config, { sub: user.id, role: user.role as 'user' | 'admin' }, now());
    const licence = await issueLicence(config, db, { id: user.id, name: user.name }, now());
    return { user: toUserDto(user), accessToken, licence };
  }

  app.post('/register', rateLimitMiddleware(registerLimiter, now, (c) => clientIp(c)), async (c) => {
    const input = await parseJsonBody(c, registerSchema);

    if (await findUserByEmail(db, input.email)) {
      throw new ApiError(409, 'email_taken', 'An account with this email already exists.');
    }
    if (await findUserByPhone(db, input.phone)) {
      throw new ApiError(409, 'phone_taken', 'An account with this phone number already exists.');
    }

    const passwordHash = await hashPassword(input.password);
    const role = config.ADMIN_EMAIL && input.email === config.ADMIN_EMAIL.toLowerCase() ? 'admin' : 'user';
    const user = await createUser(db, { name: input.name, email: input.email, phone: input.phone, passwordHash, role });

    const verifyToken = await createEmailVerification(db, user.id, now());
    const verifyMail = linkEmail({
      subject: 'Verify your CaseCapture email / تأكيد بريدك الإلكتروني',
      introEn: 'Welcome to CaseCapture! Please verify your email address:',
      introAr: 'أهلاً بك في CaseCapture! يرجى تأكيد بريدك الإلكتروني:',
      url: `${config.APP_URL}/verify-email?token=${verifyToken}`,
      ctaEn: 'Verify email',
      ctaAr: 'تأكيد البريد',
    });
    await mailer.send({ to: user.email, ...verifyMail });

    const session = await createSessionFamily(db, user.id, { userAgent: c.req.header('user-agent'), ip: clientIp(c) }, now());
    setRefreshCookie(c, session.token);

    const payload = await issueAuthPayload(user);
    return c.json(payload, 201);
  });

  app.post('/login', async (c) => {
    const input = await parseJsonBody(c, loginSchema);
    const ip = clientIp(c);
    if (!loginLimiter.consume(`${ip}:${input.identifier}`, now())) {
      return sendError(c, 429, 'rate_limited', 'Too many attempts. Please try again later.');
    }

    let user: UserRow | undefined;
    if (isEmail(input.identifier)) {
      user = await findUserByEmail(db, input.identifier.trim().toLowerCase());
    } else {
      const phone = normalizePhone(input.identifier);
      if (phone) user = await findUserByPhone(db, phone);
    }

    const passwordHash = user?.passwordHash ?? (await getDummyHash());
    const valid = await verifyPassword(passwordHash, input.password);

    if (!user || !valid) {
      throw new ApiError(401, 'invalid_credentials', 'Incorrect email/phone or password.');
    }
    if (user.status === 'suspended') {
      throw new ApiError(403, 'account_suspended', 'This account has been suspended.');
    }

    await touchLastLogin(db, user.id, new Date(now()));

    const session = await createSessionFamily(db, user.id, { userAgent: c.req.header('user-agent'), ip }, now());
    setRefreshCookie(c, session.token);

    const payload = await issueAuthPayload(user);
    return c.json(payload, 200);
  });

  app.post('/refresh', async (c) => {
    const token = getCookie(c, REFRESH_COOKIE_NAME);
    if (!token) {
      throw new ApiError(401, 'invalid_refresh', 'No refresh token presented.');
    }

    const rotated = await rotateSession(db, token, { userAgent: c.req.header('user-agent'), ip: clientIp(c) }, now());
    setRefreshCookie(c, rotated.token);

    const user = await findUserById(db, rotated.userId);
    if (!user) throw new ApiError(401, 'invalid_refresh', 'Account no longer exists.');

    const payload = await issueAuthPayload(user);
    return c.json(payload, 200);
  });

  app.post('/logout', async (c) => {
    const token = getCookie(c, REFRESH_COOKIE_NAME);
    if (token) {
      await revokeSessionByToken(db, token, new Date(now()));
    }
    deleteCookie(c, REFRESH_COOKIE_NAME, { path: REFRESH_COOKIE_PATH });
    return c.body(null, 204);
  });

  app.post('/forgot', rateLimitMiddleware(forgotLimiter, now, (c) => clientIp(c)), async (c) => {
    const input = await parseJsonBody(c, forgotSchema);
    const user = await findUserByEmail(db, input.email);
    if (user) {
      const token = await createPasswordReset(db, user.id, now());
      const mail = linkEmail({
        subject: 'Reset your CaseCapture password / إعادة تعيين كلمة المرور',
        introEn: 'We received a request to reset your password. This link is valid for 30 minutes:',
        introAr: 'تلقينا طلبًا لإعادة تعيين كلمة المرور الخاصة بك. صالح لمدة 30 دقيقة:',
        url: `${config.APP_URL}/reset-password?token=${token}`,
        ctaEn: 'Reset password',
        ctaAr: 'إعادة تعيين كلمة المرور',
      });
      await mailer.send({ to: user.email, ...mail });
    }
    return c.json({ ok: true }, 200);
  });

  app.post('/reset', async (c) => {
    const input = await parseJsonBody(c, resetSchema);
    const consumed = await consumePasswordReset(db, input.token, now());
    if (!consumed) {
      throw new ApiError(400, 'invalid_token', 'This reset link is invalid, used, or expired.');
    }
    const passwordHash = await hashPassword(input.password);
    await setPasswordHash(db, consumed.userId, passwordHash, new Date(now()));
    await revokeAllForUser(db, consumed.userId, new Date(now()));
    return c.json({ ok: true }, 200);
  });

  app.post('/verify-email', async (c) => {
    const input = await parseJsonBody(c, verifyEmailSchema);
    const userId = await consumeEmailVerification(db, input.token, now());
    if (!userId) {
      throw new ApiError(400, 'invalid_token', 'This verification link is invalid, used, or expired.');
    }
    await markEmailVerified(db, userId, new Date(now()));
    return c.json({ ok: true }, 200);
  });

  app.post('/resend-verification', requireAuth(config), async (c) => {
    const { userId } = getAuth(c);
    const user = await findUserById(db, userId);
    if (!user) return sendError(c, 404, 'not_found', 'User not found.');

    const token = await createEmailVerification(db, user.id, now());
    const mail = linkEmail({
      subject: 'Verify your CaseCapture email / تأكيد بريدك الإلكتروني',
      introEn: 'Please verify your email address:',
      introAr: 'يرجى تأكيد بريدك الإلكتروني:',
      url: `${config.APP_URL}/verify-email?token=${token}`,
      ctaEn: 'Verify email',
      ctaAr: 'تأكيد البريد',
    });
    await mailer.send({ to: user.email, ...mail });
    return c.json({ ok: true }, 200);
  });

  return app;
}

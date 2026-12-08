import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import {
  AUTH_CALL_HEADER,
  registerSchema,
  loginSchema,
  forgotSchema,
  resetSchema,
  verifyEmailSchema,
  confirmEmailSchema,
  acceptInviteSchema,
  mfaEnableSchema,
  mfaLoginSchema,
  isEmail,
  isStaff,
  normalizePhone,
  type ConfirmEmailResponse,
  type MfaEnableResponse,
  type MfaRequiredResponse,
  type MfaSetupResponse,
} from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { parseJsonBody } from '../lib/validate.js';
import { runAtomic } from '../db/atomic.js';
import { sql } from 'drizzle-orm';
import { ApiError, sendError } from '../lib/errors.js';
import { createRateLimiter, rateLimitMiddleware, clientIp } from '../lib/rateLimit.js';
import { hashPassword, verifyPassword, getDummyHash } from '../lib/password.js';
import { signAccessToken, signMfaToken, verifyMfaToken } from '../lib/tokens.js';
import { issueLicence } from '../lib/licence.js';
import { requireAuth, getAuth, mfaSkipped } from '../lib/authMiddleware.js';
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
import { findInviterId } from '../services/referrals.js';
import { createSessionFamily, rotateSession, revokeSessionByToken, revokeAllForUser, refreshTtlMs, REFRESH_COOKIE_NAME } from '../services/sessions.js';
import { createPasswordReset, consumePasswordReset } from '../services/passwordResets.js';
import { createEmailVerification, consumeEmailVerification } from '../services/emailVerifications.js';
import { confirmEmailChange, closeOpenLinksStmts } from '../services/emailChanges.js';
import { linkEmail } from '../services/mailer.js';
import { claimEmailInvites } from '../services/teamCases.js';
import { logAuthEvent, requestMeta } from '../services/authEvents.js';
import { beginTotpSetup, confirmTotpSetup, consumeRecoveryCode, isTotpEnabled, verifyLoginCode } from '../services/staffMfa.js';
import { getRegistrationSettings } from '../services/consoleSettings.js';
import { acceptStaffInvite } from '../services/team.js';

const REFRESH_COOKIE_PATH = '/v1/auth';

export function createAuthRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, config, mailer, now } = deps;

  const loginLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 10 });
  const registerLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 100 });
  const forgotLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 5 });
  const mfaLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 10 });
  const inviteLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 10 });
  const confirmEmailLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 20 });

  /** Is the cookie sent over https only? (Local http development cannot: a Secure cookie would never be stored.) */
  const secureCookie = config.NODE_ENV === 'production' || config.APP_URL.startsWith('https:');

  /**
   * "Remember me" off (and not staff): no maxAge, so the browser forgets the cookie when it closes.
   * SameSite=None (with Secure) so the sign-in also works inside our own page when another site frames it (the "link for another app"). That makes the cookie travel on cross-site requests,
   * which is why the two routes that use it (`/refresh`, `/logout`) demand the custom header `X-CC-Auth`: a request with it needs a CORS pre-flight, and our CORS list lets only our own origin
   * through, so another site can neither call them nor read the answer. In local http development Secure is impossible, so the cookie stays Lax there.
   */
  function setRefreshCookie(c: Context, token: string, staff: boolean, persistent = true) {
    setCookie(c, REFRESH_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: secureCookie ? 'None' : 'Lax',
      path: REFRESH_COOKIE_PATH,
      secure: secureCookie,
      ...(persistent || staff ? { maxAge: Math.floor(refreshTtlMs(staff, persistent) / 1000) } : {}),
    });
  }

  function clearRefreshCookie(c: Context) {
    deleteCookie(c, REFRESH_COOKIE_NAME, { path: REFRESH_COOKIE_PATH, secure: secureCookie, sameSite: secureCookie ? 'None' : 'Lax' });
  }

  /** Staff who have not switched on two-step login yet get a limited token and must enrol before using the console. */
  async function needsMfaSetup(user: UserRow): Promise<boolean> {
    return isStaff(user.role) && !mfaSkipped(config) && !(await isTotpEnabled(db, user.id));
  }

  async function issueAuthPayload(user: UserRow) {
    const setupRequired = await needsMfaSetup(user);
    const accessToken = await signAccessToken(config, { sub: user.id, role: user.role as never, name: user.name, ...(setupRequired ? { mfa: 'setup_required' as const } : {}) }, now());
    const licence = await issueLicence(config, db, { id: user.id, name: user.name }, now());
    return { user: toUserDto(user), accessToken, licence, ...(setupRequired ? { mfaSetupRequired: true as const } : {}) };
  }

  /** Everything that happens after a fully verified login (password, and the authenticator code for staff). */
  async function finishLogin(c: Context, user: UserRow, persistent = true) {
    const meta = requestMeta(c);
    await touchLastLogin(db, user.id, new Date(now()));
    const session = await createSessionFamily(db, user.id, { userAgent: meta.userAgent ?? undefined, ip: meta.ip, deviceLabel: meta.deviceLabel ?? undefined }, now(), isStaff(user.role), persistent);
    setRefreshCookie(c, session.token, isStaff(user.role), persistent);
    await logAuthEvent(db, config, { userId: user.id, type: 'login', meta, now: now() });
    return c.json(await issueAuthPayload(user), 200);
  }

  app.post('/register', rateLimitMiddleware(registerLimiter, now, (c) => clientIp(c)), async (c) => {
    if (c.req.header(AUTH_CALL_HEADER) !== '1') throw new ApiError(403, 'forbidden_call', 'This call must come from the CaseCapture app.');
    const input = await parseJsonBody(c, registerSchema);

    const adminEmails = (config.ADMIN_EMAIL ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    const isOwnerEmail = adminEmails.includes(input.email);
    // Reserve the owner address: once an owner exists, nobody else may claim it.
    if (isOwnerEmail) {
      const [existingOwner] = await db.all(sql`select id from users where role = 'owner' limit 1`) as { id: string }[];
      if (existingOwner) throw new ApiError(409, 'email_taken', 'An account with this email already exists.');
    }
    // The owner can close registration; the owner's own account can always be created.
    if (!isOwnerEmail && !(await getRegistrationSettings(db)).open) {
      throw new ApiError(403, 'registration_closed', 'Registration is closed right now.');
    }

    if (await findUserByEmail(db, input.email)) {
      throw new ApiError(409, 'email_taken', 'An account with this email already exists.');
    }
    if (await findUserByPhone(db, input.phone)) {
      throw new ApiError(409, 'phone_taken', 'An account with this phone number already exists.');
    }

    const passwordHash = await hashPassword(input.password);
    const role = isOwnerEmail ? 'owner' : 'user';
    // An invite code of another active dentist is remembered; anything else is ignored (it must never block a sign-up).
    const referredBy = role === 'user' ? await findInviterId(db, input.ref) : null;
    const user = await createUser(db, { name: input.name, email: input.email, phone: input.phone, passwordHash, role, referredBy, signupSource: input.src ?? null, visitor: input.visitor ?? null, shareFrom: input.shareFrom ?? null }, now());

    const verifyToken = await createEmailVerification(db, user.id, now());
    const verifyMail = linkEmail({
      subject: 'Verify your CaseCapture email / تأكيد بريدك الإلكتروني',
      introEn: 'Welcome to CaseCapture! Please verify your email address:',
      introAr: 'أهلا بك في CaseCapture! يرجى تأكيد بريدك الإلكتروني:',
      url: `${config.APP_URL}/verify-email?token=${verifyToken}`,
      ctaEn: 'Verify email',
      ctaAr: 'تأكيد البريد',
    });
    await mailer.send({ to: user.email, ...verifyMail });

    const meta = requestMeta(c);
    const session = await createSessionFamily(db, user.id, { userAgent: meta.userAgent ?? undefined, ip: meta.ip, deviceLabel: meta.deviceLabel ?? undefined }, now(), isStaff(user.role));
    setRefreshCookie(c, session.token, isStaff(user.role));

    const payload = await issueAuthPayload(user);
    return c.json(payload, 201);
  });

  app.post('/login', async (c) => {
    if (c.req.header(AUTH_CALL_HEADER) !== '1') throw new ApiError(403, 'forbidden_call', 'This call must come from the CaseCapture app.');
    const input = await parseJsonBody(c, loginSchema);
    const ip = clientIp(c);
    const normalizedId = isEmail(input.identifier) ? input.identifier.trim().toLowerCase() : (normalizePhone(input.identifier) ?? input.identifier);
    if (!(await loginLimiter.consume(`ip:${ip}`, now())) || !(await loginLimiter.consume(`${ip}:${normalizedId}`, now()))) {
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
    const meta = requestMeta(c);

    if (!user || !valid) {
      await logAuthEvent(db, config, { userId: user?.id ?? null, type: 'login_failed', meta, now: now(), ...(user ? {} : { identifier: input.identifier }) });
      throw new ApiError(401, 'invalid_credentials', 'Incorrect email/phone or password.');
    }
    if (user.status === 'suspended') {
      await logAuthEvent(db, config, { userId: user.id, type: 'login_failed', meta, now: now() });
      throw new ApiError(403, 'account_suspended', 'This account has been suspended.');
    }

    // Staff with two-step login: the password alone opens nothing. No session exists until the code is checked.
    if (isStaff(user.role) && !mfaSkipped(config) && (await isTotpEnabled(db, user.id))) {
      const body: MfaRequiredResponse = { mfaRequired: true, mfaToken: await signMfaToken(config, user.id, now()) };
      return c.json(body, 200);
    }

    // Staff sessions are always the short kind, so the choice only matters for dentists (who have no second step).
    return finishLogin(c, user, input.remember !== false);
  });

  // Second step of a staff login.
  app.post('/mfa', async (c) => {
    if (c.req.header(AUTH_CALL_HEADER) !== '1') throw new ApiError(403, 'forbidden_call', 'This call must come from the CaseCapture app.');
    const input = await parseJsonBody(c, mfaLoginSchema);
    let userId: string;
    try {
      userId = await verifyMfaToken(config, input.mfaToken);
    } catch {
      throw new ApiError(401, 'invalid_mfa_token', 'This sign-in step has expired. Please enter your password again.');
    }
    if (!(await mfaLimiter.consume(`mfa:${userId}`, now()))) {
      return sendError(c, 429, 'rate_limited', 'Too many attempts. Please try again later.');
    }
    const user = await findUserById(db, userId);
    if (!user || user.status !== 'active' || !isStaff(user.role)) {
      throw new ApiError(401, 'invalid_mfa_token', 'This sign-in step has expired. Please enter your password again.');
    }

    const ok = input.code !== undefined ? await verifyLoginCode(db, config, user.id, input.code, now()) : await consumeRecoveryCode(db, user.id, input.recoveryCode!, now());
    if (!ok) {
      await logAuthEvent(db, config, { userId: user.id, type: 'mfa_failed', meta: requestMeta(c), now: now() });
      throw new ApiError(401, 'invalid_mfa_code', 'That code is not correct.');
    }
    return finishLogin(c, user);
  });

  // ---- enrol two-step login (needs a signed-in staff account; works even while the console is still locked)
  async function requireStaffUser(c: Context): Promise<UserRow> {
    const user = await findUserById(db, getAuth(c).userId);
    if (!user || user.status !== 'active' || !isStaff(user.role)) throw new ApiError(403, 'forbidden', 'Staff access is required.');
    return user;
  }

  app.get('/mfa/status', requireAuth(config, db), async (c) => {
    const user = await requireStaffUser(c);
    return c.json({ enabled: await isTotpEnabled(db, user.id), required: !mfaSkipped(config) });
  });

  app.post('/mfa/setup', requireAuth(config, db), async (c) => {
    const user = await requireStaffUser(c);
    const body: MfaSetupResponse = await beginTotpSetup(db, config, { id: user.id, email: user.email }, now());
    return c.json(body, 200);
  });

  app.post('/mfa/enable', requireAuth(config, db), async (c) => {
    const user = await requireStaffUser(c);
    const { code } = await parseJsonBody(c, mfaEnableSchema);
    if (!(await mfaLimiter.consume(`mfa-enable:${user.id}`, now()))) {
      return sendError(c, 429, 'rate_limited', 'Too many attempts. Please try again later.');
    }
    let recoveryCodes: string[];
    try {
      recoveryCodes = await confirmTotpSetup(db, config, user.id, code, now());
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_mfa_code') {
        await logAuthEvent(db, config, { userId: user.id, type: 'mfa_failed', meta: requestMeta(c), now: now() });
      }
      throw err;
    }
    await logAuthEvent(db, config, { userId: user.id, type: 'mfa_enabled', meta: requestMeta(c), now: now() });
    const body: MfaEnableResponse = { recoveryCodes };
    return c.json(body, 200);
  });

  // ---- staff invitations (public: the invited person is not a user yet)
  app.post('/accept-invite', rateLimitMiddleware(inviteLimiter, now, (c) => clientIp(c)), async (c) => {
    const input = await parseJsonBody(c, acceptInviteSchema);
    const result = await acceptStaffInvite(deps, input, { ip: clientIp(c), userAgent: c.req.header('user-agent') ?? null });
    return c.json(result, 200);
  });

  /** The two routes that read the sign-in cookie must be called by our own app (see `setRefreshCookie`). */
  const requireOwnCall: MiddlewareHandler = async (c, next) => {
    if (c.req.header(AUTH_CALL_HEADER) !== '1') throw new ApiError(403, 'forbidden_call', 'This call must come from the CaseCapture app.');
    await next();
  };

  app.post('/refresh', requireOwnCall, async (c) => {
    const token = getCookie(c, REFRESH_COOKIE_NAME);
    if (!token) {
      throw new ApiError(401, 'invalid_refresh', 'No refresh token presented.');
    }

    const meta = requestMeta(c);
    let rotated;
    try {
      rotated = await rotateSession(db, token, { userAgent: meta.userAgent ?? undefined, ip: meta.ip }, now());
    } catch (err) {
      // A dead token must not be sent again and again: drop the cookie.
      if (err instanceof ApiError && err.status === 401) clearRefreshCookie(c);
      throw err;
    }

    const user = await findUserById(db, rotated.userId);
    if (!user) {
      clearRefreshCookie(c);
      throw new ApiError(401, 'invalid_refresh', 'Account no longer exists.');
    }
    if (user.status === 'suspended') {
      await revokeAllForUser(db, user.id, new Date(now()));
      clearRefreshCookie(c);
      throw new ApiError(403, 'account_suspended', 'This account has been suspended.');
    }
    setRefreshCookie(c, rotated.token, isStaff(user.role), rotated.persistent);
    await logAuthEvent(db, config, { userId: user.id, type: 'refresh', meta, now: now() });

    const payload = await issueAuthPayload(user);
    return c.json(payload, 200);
  });

  app.post('/logout', requireOwnCall, async (c) => {
    const token = getCookie(c, REFRESH_COOKIE_NAME);
    if (token) {
      const userId = await revokeSessionByToken(db, token, new Date(now()));
      if (userId) await logAuthEvent(db, config, { userId, type: 'logout', meta: requestMeta(c), now: now() });
    }
    deleteCookie(c, REFRESH_COOKIE_NAME, { path: REFRESH_COOKIE_PATH, secure: secureCookie, sameSite: secureCookie ? 'None' : 'Lax' });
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
        introAr: 'تلقينا طلبا لإعادة تعيين كلمة المرور الخاصة بك. صالح لمدة 30 دقيقة:',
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
    await runAtomic(db, closeOpenLinksStmts(db, consumed.userId, now()));
    await logAuthEvent(db, config, { userId: consumed.userId, type: 'password_reset', meta: requestMeta(c), now: now() });
    return c.json({ ok: true }, 200);
  });

  app.post('/verify-email', async (c) => {
    const input = await parseJsonBody(c, verifyEmailSchema);
    const userId = await consumeEmailVerification(db, input.token, now());
    if (!userId) {
      throw new ApiError(400, 'invalid_token', 'This verification link is invalid, used, or expired.');
    }
    await markEmailVerified(db, userId, new Date(now()));
    // A dentist who invited this address to a shared case before the account existed: the invitation becomes a membership now that the address is verified.
    // It never fails the verification (the case list claims it again the next time it is asked for).
    try {
      await claimEmailInvites(db, userId, now());
    } catch (err) {
      console.error('[team] could not claim the invitations by e-mail:', err instanceof Error ? err.name : 'unknown error');
    }
    return c.json({ ok: true }, 200);
  });

  // The link of "Change my e-mail" (public: it is opened from the mailbox, maybe on another device). One guarded batch moves the account to the new address.
  // The answer carries the new address so the page can say it, and the signed-in device refreshes its session.
  app.post('/confirm-email', rateLimitMiddleware(confirmEmailLimiter, now, (c) => clientIp(c)), async (c) => {
    c.header('Cache-Control', 'private, no-store');
    const input = await parseJsonBody(c, confirmEmailSchema);
    const changed = await confirmEmailChange(db, input.token, now());
    // Invitations to a shared case that were sent to the new address become memberships now. Never fails the change.
    try {
      await claimEmailInvites(db, changed.userId, now());
    } catch (err) {
      console.error('[team] could not claim the invitations by e-mail:', err instanceof Error ? err.name : 'unknown error');
    }
    const body: ConfirmEmailResponse = { ok: true, email: changed.email };
    return c.json(body, 200);
  });

  app.post('/resend-verification', requireAuth(config, db), async (c) => {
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

import { describe, expect, it } from 'vitest';
import { registerSchema, loginSchema, resetSchema, passwordCheckSchema } from './auth.js';

function issueCodes(result: { success: false; error: { issues: { message: string }[] } }) {
  return result.error.issues.map((issue) => issue.message);
}

describe('registerSchema', () => {
  const valid = { name: 'Dr Mona', phone: '01012345678', email: 'Mona@Example.com', password: 'goodpass1' };

  it('accepts a valid registration and normalizes phone/email', () => {
    const result = registerSchema.safeParse(valid);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.phone).toBe('+201012345678');
      expect(result.data.email).toBe('mona@example.com');
    }
  });

  it('accepts where the dentist first met us (share or file), and nothing else', () => {
    expect(registerSchema.safeParse({ ...valid, src: 'share' }).success).toBe(true);
    expect(registerSchema.safeParse({ ...valid, src: 'file' }).success).toBe(true);
    expect(registerSchema.safeParse(valid).success).toBe(true);
    for (const src of ['x', '', 'SHARE', 7, null]) expect(registerSchema.safeParse({ ...valid, src }).success, String(src)).toBe(false);
  });

  it('accepts the anonymous visit id a browser carried from a shared page (16-32 URL-safe characters), and nothing else', () => {
    const ok = ['abcdefghijklmnop', 'A_b-C_d-E_f-G_h-I_j-K_l-M_n-O_p', 'x'.repeat(32), '0123456789ABCDEF'];
    for (const visitor of ok) expect(registerSchema.safeParse({ ...valid, visitor }).success, visitor).toBe(true);
    expect(registerSchema.safeParse(valid).success).toBe(true);
    for (const visitor of ['short', 'x'.repeat(15), 'x'.repeat(33), 'has space 1234567890', 'dr.ali@example.com1', 'ünïcödé-1234567890', '', 7, null]) {
      expect(registerSchema.safeParse({ ...valid, visitor }).success, String(visitor)).toBe(false);
    }
    const parsed = registerSchema.safeParse({ ...valid, visitor: 'abcdefghijklmnop' });
    expect(parsed.success && parsed.data.visitor).toBe('abcdefghijklmnop');
  });

  it('rejects a too-short password', () => {
    const result = registerSchema.safeParse({ ...valid, password: 'short1' });
    expect(result.success).toBe(false);
    if (!result.success) expect(issueCodes(result)).toContain('password_too_short');
  });

  it('rejects an all-digit password', () => {
    const result = registerSchema.safeParse({ ...valid, password: '12345678' });
    expect(result.success).toBe(false);
    if (!result.success) expect(issueCodes(result)).toContain('password_only_digits');
  });

  it('rejects an invalid phone', () => {
    const result = registerSchema.safeParse({ ...valid, phone: '123' });
    expect(result.success).toBe(false);
    if (!result.success) expect(issueCodes(result)).toContain('phone_invalid');
  });

  it('rejects an invalid email', () => {
    const result = registerSchema.safeParse({ ...valid, email: 'not-an-email' });
    expect(result.success).toBe(false);
    if (!result.success) expect(issueCodes(result)).toContain('email_invalid');
  });

  it('rejects a name that is too short', () => {
    const result = registerSchema.safeParse({ ...valid, name: 'A' });
    expect(result.success).toBe(false);
    if (!result.success) expect(issueCodes(result)).toContain('name_invalid');
  });
});

describe('loginSchema', () => {
  it('accepts email or phone as identifier', () => {
    expect(loginSchema.safeParse({ identifier: 'a@b.com', password: 'x' }).success).toBe(true);
    expect(loginSchema.safeParse({ identifier: '01012345678', password: 'x' }).success).toBe(true);
  });
});

describe('resetSchema', () => {
  it('applies the same password rules as register', () => {
    const result = resetSchema.safeParse({ token: 't', password: '11111111' });
    expect(result.success).toBe(false);
    if (!result.success) expect(issueCodes(result)).toContain('password_only_digits');
  });
});

describe('passwordCheckSchema', () => {
  it('takes exactly one password of 1 to 200 characters', () => {
    expect(passwordCheckSchema.safeParse({ password: 'x' }).success).toBe(true);
    expect(passwordCheckSchema.safeParse({ password: 'x'.repeat(200) }).success).toBe(true);
    expect(passwordCheckSchema.safeParse({ password: '' }).success).toBe(false);
    expect(passwordCheckSchema.safeParse({ password: 'x'.repeat(201) }).success).toBe(false);
    expect(passwordCheckSchema.safeParse({}).success).toBe(false);
    expect(passwordCheckSchema.safeParse({ password: 1 }).success).toBe(false);
    expect(passwordCheckSchema.safeParse({ password: 'x', extra: 1 }).success).toBe(false);
  });
});

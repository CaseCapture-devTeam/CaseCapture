import { describe, expect, it } from 'vitest';
import { registerSchema, loginSchema, resetSchema } from './auth.js';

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

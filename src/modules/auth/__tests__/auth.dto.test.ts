import { describe, it, expect } from 'vitest';
import {
  RegisterDto,
  LoginDto,
  ForgotPasswordDto,
  ResetPasswordDto,
  ChangePasswordDto,
  VerifyEmailDto,
} from '../auth.dto.js';

// ─── RegisterDto ──────────────────────────────────────

describe('RegisterDto', () => {
  const validPayload = {
    email: 'user@example.com',
    password: 'SecurePass@123',
    passwordConfirm: 'SecurePass@123',
    firstName: 'María',
    lastName: 'García',
    phone: '+573001234567',
    acceptTerms: true as const,
  };

  it('accepts a valid registration payload', () => {
    const result = RegisterDto.safeParse(validPayload);
    expect(result.success).toBe(true);
  });

  it('lowercases and trims the email', () => {
    const result = RegisterDto.safeParse({ ...validPayload, email: '  USER@EXAMPLE.COM  ' });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.email).toBe('user@example.com');
  });

  it('rejects mismatched passwords', () => {
    const result = RegisterDto.safeParse({ ...validPayload, passwordConfirm: 'Other@12345' });
    expect(result.success).toBe(false);
    if (!result.success) {
      const paths = result.error.errors.map((e) => e.path.join('.'));
      expect(paths).toContain('passwordConfirm');
    }
  });

  it('rejects a weak password (no special char)', () => {
    const result = RegisterDto.safeParse({ ...validPayload, password: 'NoSpecial1', passwordConfirm: 'NoSpecial1' });
    expect(result.success).toBe(false);
  });

  it('rejects a password shorter than 8 chars', () => {
    const result = RegisterDto.safeParse({ ...validPayload, password: 'Sh@1', passwordConfirm: 'Sh@1' });
    expect(result.success).toBe(false);
  });

  it('rejects when acceptTerms is false', () => {
    const result = RegisterDto.safeParse({ ...validPayload, acceptTerms: false });
    expect(result.success).toBe(false);
  });

  it('rejects an invalid email', () => {
    const result = RegisterDto.safeParse({ ...validPayload, email: 'not-an-email' });
    expect(result.success).toBe(false);
  });

  it('rejects a firstName shorter than 2 chars', () => {
    const result = RegisterDto.safeParse({ ...validPayload, firstName: 'A' });
    expect(result.success).toBe(false);
  });

  it('accepts missing phone (optional field)', () => {
    const { phone: _omitted, ...withoutPhone } = validPayload;
    const result = RegisterDto.safeParse(withoutPhone);
    expect(result.success).toBe(true);
  });

  it('rejects an invalid phone format', () => {
    const result = RegisterDto.safeParse({ ...validPayload, phone: 'not-a-phone' });
    expect(result.success).toBe(false);
  });
});

// ─── LoginDto ─────────────────────────────────────────

describe('LoginDto', () => {
  it('accepts valid credentials', () => {
    const result = LoginDto.safeParse({ email: 'user@example.com', password: 'any' });
    expect(result.success).toBe(true);
  });

  it('lowercases the email', () => {
    const result = LoginDto.safeParse({ email: 'USER@EXAMPLE.COM', password: 'any' });
    expect(result.success && result.data.email).toBe('user@example.com');
  });


  it('rejects empty password', () => {
    const result = LoginDto.safeParse({ email: 'user@example.com', password: '' });
    expect(result.success).toBe(false);
  });
});

// ─── ForgotPasswordDto ────────────────────────────────

describe('ForgotPasswordDto', () => {
  it('accepts a valid email', () => {
    expect(ForgotPasswordDto.safeParse({ email: 'user@example.com' }).success).toBe(true);
  });

  it('rejects invalid email', () => {
    expect(ForgotPasswordDto.safeParse({ email: 'bad' }).success).toBe(false);
  });
});

// ─── ResetPasswordDto ─────────────────────────────────

describe('ResetPasswordDto', () => {
  it('accepts valid reset payload', () => {
    const result = ResetPasswordDto.safeParse({
      token: 'abc123token',
      password: 'NewPass@123',
      passwordConfirm: 'NewPass@123',
    });
    expect(result.success).toBe(true);
  });

  it('rejects mismatched passwords', () => {
    const result = ResetPasswordDto.safeParse({
      token: 'abc123token',
      password: 'NewPass@123',
      passwordConfirm: 'Different@123',
    });
    expect(result.success).toBe(false);
  });

  it('rejects missing token', () => {
    const result = ResetPasswordDto.safeParse({
      token: '',
      password: 'NewPass@123',
      passwordConfirm: 'NewPass@123',
    });
    expect(result.success).toBe(false);
  });
});

// ─── ChangePasswordDto ────────────────────────────────

describe('ChangePasswordDto', () => {
  it('accepts valid change payload', () => {
    const result = ChangePasswordDto.safeParse({
      currentPassword: 'OldPass@123',
      newPassword: 'NewPass@234',
      newPasswordConfirm: 'NewPass@234',
    });
    expect(result.success).toBe(true);
  });

  it('rejects same current and new password', () => {
    const result = ChangePasswordDto.safeParse({
      currentPassword: 'SamePass@123',
      newPassword: 'SamePass@123',
      newPasswordConfirm: 'SamePass@123',
    });
    expect(result.success).toBe(false);
  });

  it('rejects mismatched new passwords', () => {
    const result = ChangePasswordDto.safeParse({
      currentPassword: 'OldPass@123',
      newPassword: 'NewPass@234',
      newPasswordConfirm: 'DiffPass@345',
    });
    expect(result.success).toBe(false);
  });
});

// ─── VerifyEmailDto ───────────────────────────────────

describe('VerifyEmailDto', () => {
  it('accepts a valid token', () => {
    expect(VerifyEmailDto.safeParse({ token: 'ev_userid_abc123' }).success).toBe(true);
  });

  it('rejects empty token', () => {
    expect(VerifyEmailDto.safeParse({ token: '' }).success).toBe(false);
  });
});

// ─── Password policy ──────────────────────────────────

import { passwordSchema } from '../auth.dto.js';

describe('passwordSchema', () => {
  it.each(['Abcdef@123', 'Contraseña#2026', 'x9!Zx9!Zx9!Z'])('accepts %s', (pw) => {
    expect(passwordSchema.safeParse(pw).success).toBe(true);
  });

  it.each([
    ['too short', 'Ab1!abc'],
    ['no uppercase', 'abcdefg1!x'],
    ['no lowercase', 'ABCDEFG1!X'],
    ['no digit', 'Abcdefgh!x'],
    ['no symbol', 'Abcdefgh12'],
    ['too long (hash-DoS guard)', 'Aa1!'.repeat(40)],
  ])('rejects %s', (_label, pw) => {
    expect(passwordSchema.safeParse(pw).success).toBe(false);
  });
});

describe('mass assignment', () => {
  it('RegisterDto strips unknown fields such as roles / status', () => {
    const result = RegisterDto.safeParse({
      email: 'user@example.com',
      password: 'SecurePass@123',
      passwordConfirm: 'SecurePass@123',
      firstName: 'María',
      lastName: 'García',
      acceptTerms: true,
      roles: ['SUPER_ADMIN'],
      status: 'ACTIVE',
      emailVerifiedAt: '2020-01-01',
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect('roles' in result.data).toBe(false);
      expect('status' in result.data).toBe(false);
      expect('emailVerifiedAt' in result.data).toBe(false);
    }
  });
});

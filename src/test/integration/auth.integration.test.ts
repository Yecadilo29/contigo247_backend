/**
 * Auth Integration Tests
 * ─────────────────────
 * These tests hit the real HTTP layer (Express + Supertest).
 * Database is mocked at the Prisma level (see test/setup.ts).
 * Focus: request shape, status codes, cookie behaviour, error responses.
 */

import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../../app.js';

// ─── Shared mocks (Prisma is already mocked in setup.ts) ──────────────────

vi.mock('../../modules/auth/auth.service.js', () => ({
  authService: {
    register: vi.fn(),
    login: vi.fn(),
    refreshTokens: vi.fn(),
    logout: vi.fn(),
    forgotPassword: vi.fn(),
    resetPassword: vi.fn(),
  },
}));

import { authService } from '../../modules/auth/auth.service.js';

const mockedAuthService = authService as unknown as {
  [K in keyof typeof authService]: ReturnType<typeof vi.fn>;
};

const VALID_TOKENS = {
  accessToken: 'mock-access-token',
  refreshToken: 'mock-refresh-token',
  user: {
    id: 'user-id-1',
    email: 'test@contigo247.co',
    firstName: 'Ana',
    lastName: 'Torres',
    roles: ['USER'],
  },
};

// ─── POST /api/auth/register ─────────────────────────

describe('POST /api/auth/register', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns 201 and sets refreshToken cookie on success', async () => {
    mockedAuthService.register.mockResolvedValue(VALID_TOKENS);

    const res = await request(app)
      .post('/api/auth/register')
      .send({
        firstName: 'Ana',
        lastName: 'Torres',
        email: 'test@contigo247.co',
        password: 'SecurePass123!',
        phone: '+573001234567',
      });

    expect(res.status).toBe(201);
    expect(res.body.data.accessToken).toBe('mock-access-token');
    // HttpOnly cookie should be set
    const cookies: string[] = res.headers['set-cookie'] ?? [];
    expect(cookies.some((c: string) => c.startsWith('refreshToken='))).toBe(true);
  });

  it('returns 400 for missing required fields', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ email: 'not-valid' }); // missing most fields

    expect(res.status).toBe(400);
    expect(res.body.error).toBeDefined();
    // Must NOT expose stack traces
    expect(res.body.stack).toBeUndefined();
  });

  it('returns 409 when email already exists', async () => {
    mockedAuthService.register.mockRejectedValue(
      Object.assign(new Error('Email taken'), { statusCode: 409, code: 'EMAIL_TAKEN' }),
    );

    const res = await request(app)
      .post('/api/auth/register')
      .send({
        firstName: 'Ana',
        lastName: 'Torres',
        email: 'existing@contigo247.co',
        password: 'SecurePass123!',
        phone: '+573001234567',
      });

    expect(res.status).toBe(409);
    expect(res.body.stack).toBeUndefined();
  });
});

// ─── POST /api/auth/login ────────────────────────────

describe('POST /api/auth/login', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns 200 with accessToken and sets cookie', async () => {
    mockedAuthService.login.mockResolvedValue(VALID_TOKENS);

    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'test@contigo247.co', password: 'SecurePass123!' });

    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toBeDefined();
    const cookies: string[] = res.headers['set-cookie'] ?? [];
    expect(cookies.some((c: string) => c.includes('HttpOnly'))).toBe(true);
  });

  it('returns 401 for invalid credentials', async () => {
    mockedAuthService.login.mockRejectedValue(
      Object.assign(new Error('Invalid credentials'), { statusCode: 401, code: 'INVALID_CREDENTIALS' }),
    );

    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'test@contigo247.co', password: 'wrongpassword' });

    expect(res.status).toBe(401);
    expect(res.body.stack).toBeUndefined();
  });

  it('returns 429 when account is locked', async () => {
    mockedAuthService.login.mockRejectedValue(
      Object.assign(new Error('Account locked'), { statusCode: 429, code: 'ACCOUNT_LOCKED' }),
    );

    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'locked@contigo247.co', password: 'anypassword' });

    expect(res.status).toBe(429);
  });

  it('returns 400 for malformed request body', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'not-an-email' }); // missing password, invalid email

    expect(res.status).toBe(400);
  });
});

// ─── POST /api/auth/refresh ──────────────────────────

describe('POST /api/auth/refresh', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns 200 and new tokens when cookie is valid', async () => {
    mockedAuthService.refreshTokens.mockResolvedValue({
      ...VALID_TOKENS,
      accessToken: 'new-access-token',
      refreshToken: 'new-refresh-token',
    });

    const res = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', 'refreshToken=valid-refresh-token');

    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toBe('new-access-token');
  });

  it('returns 401 if no refresh token cookie', async () => {
    const res = await request(app).post('/api/auth/refresh');

    expect(res.status).toBe(401);
  });

  it('returns 401 for reused (stolen) refresh token', async () => {
    mockedAuthService.refreshTokens.mockRejectedValue(
      Object.assign(new Error('Token reuse detected'), { statusCode: 401, code: 'TOKEN_REUSE_DETECTED' }),
    );

    const res = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', 'refreshToken=reused-token');

    expect(res.status).toBe(401);
  });
});

// ─── POST /api/auth/logout ───────────────────────────

describe('POST /api/auth/logout', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns 204 and clears cookie', async () => {
    mockedAuthService.logout.mockResolvedValue(undefined);

    const res = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', 'refreshToken=valid-refresh-token');

    expect(res.status).toBe(204);
    const cookies: string[] = res.headers['set-cookie'] ?? [];
    // Cookie should be cleared (Max-Age=0 or expires in the past)
    const refreshCookie = cookies.find((c: string) => c.startsWith('refreshToken='));
    expect(refreshCookie).toBeDefined();
    expect(
      refreshCookie?.includes('Max-Age=0') || refreshCookie?.includes('expires=Thu, 01 Jan 1970'),
    ).toBe(true);
  });
});

// ─── POST /api/auth/forgot-password ─────────────────

describe('POST /api/auth/forgot-password', () => {
  beforeEach(() => vi.clearAllMocks());

  it('always returns 200 (email enumeration prevention)', async () => {
    // Existing user
    mockedAuthService.forgotPassword.mockResolvedValue(undefined);
    const res1 = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'exists@contigo247.co' });
    expect(res1.status).toBe(200);

    // Non-existing user
    mockedAuthService.forgotPassword.mockResolvedValue(undefined);
    const res2 = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'notfound@contigo247.co' });
    expect(res2.status).toBe(200);
  });
});

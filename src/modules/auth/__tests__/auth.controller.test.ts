import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import { authController } from '../auth.controller.js';
import { authService } from '../auth.service.js';
import {
  AuthenticationError,
  ConflictError,
} from '../../../common/errors/AppError.js';
import type { AuthenticatedRequest } from '../../../common/types/index.js';

// ─── Mocks ────────────────────────────────────────────

vi.mock('../auth.service.js');

const mockedService = authService as unknown as {
  [K in keyof typeof authService]: ReturnType<typeof vi.fn>;
};

// ─── Helpers ──────────────────────────────────────────

function makeRes() {
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    cookie: vi.fn().mockReturnThis(),
    clearCookie: vi.fn().mockReturnThis(),
  } as unknown as Response;
  return res;
}

function makeNext() {
  return vi.fn() as unknown as NextFunction;
}

const mockTokens = {
  accessToken: 'mock.access.token',
  refreshToken: 'mock.refresh.token',
  expiresIn: 900,
};

const mockUser = {
  id: 'user-uuid-1',
  email: 'user@example.com',
  firstName: 'María',
  lastName: 'García',
  roles: ['USER'],
  emailVerifiedAt: null,
  createdAt: new Date().toISOString(),
};

// ─── register ─────────────────────────────────────────

describe('authController.register', () => {
  const validBody = {
    email: 'new@example.com',
    password: 'SecurePass@1',
    passwordConfirm: 'SecurePass@1',
    firstName: 'Juan',
    lastName: 'Pérez',
    acceptTerms: true,
  };

  beforeEach(() => vi.clearAllMocks());

  it('returns 201 with user and accessToken on success', async () => {
    mockedService.register.mockResolvedValue({ user: mockUser, tokens: mockTokens });

    const req = { body: validBody, cookies: {}, headers: {}, socket: {} } as Request;
    const res = makeRes();
    const next = makeNext();

    await authController.register(req, res, next);

    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: true,
        data: expect.objectContaining({
          accessToken: mockTokens.accessToken,
          user: expect.objectContaining({ email: mockUser.email }),
        }),
      }),
    );
    expect(res.cookie).toHaveBeenCalledWith(
      'refreshToken',
      mockTokens.refreshToken,
      expect.objectContaining({ httpOnly: true }),
    );
  });

  it('calls next with ConflictError when email exists', async () => {
    mockedService.register.mockRejectedValue(new ConflictError('Email exists'));

    const req = { body: validBody, cookies: {}, headers: {}, socket: {} } as Request;
    const res = makeRes();
    const next = makeNext();

    await authController.register(req, res, next);

    expect(next).toHaveBeenCalledWith(expect.any(ConflictError));
  });

  it('calls next with ZodError on invalid payload', async () => {
    const req = { body: { email: 'bad' }, cookies: {}, headers: {}, socket: {} } as Request;
    const res = makeRes();
    const next = makeNext();

    await authController.register(req, res, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ name: 'ZodError' }));
  });
});

// ─── login ────────────────────────────────────────────

describe('authController.login', () => {
  const validBody = { email: 'user@example.com', password: 'Pass@1' };

  beforeEach(() => vi.clearAllMocks());

  it('returns 200 with tokens on successful login', async () => {
    mockedService.login.mockResolvedValue({ user: mockUser, tokens: mockTokens });

    const req = { body: validBody, cookies: {}, headers: {}, socket: {} } as Request;
    const res = makeRes();
    const next = makeNext();

    await authController.login(req, res, next);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ success: true }),
    );
    expect(res.cookie).toHaveBeenCalled();
  });

  it('calls next with AuthenticationError for bad credentials', async () => {
    mockedService.login.mockRejectedValue(new AuthenticationError('Invalid credentials'));

    const req = { body: validBody, cookies: {}, headers: {}, socket: {} } as Request;
    const res = makeRes();
    const next = makeNext();

    await authController.login(req, res, next);

    expect(next).toHaveBeenCalledWith(expect.any(AuthenticationError));
  });
});

// ─── refresh ──────────────────────────────────────────

describe('authController.refresh', () => {
  beforeEach(() => vi.clearAllMocks());

  it('uses refresh token from cookie', async () => {
    mockedService.refreshTokens.mockResolvedValue(mockTokens);

    const req = {
      cookies: { refreshToken: 'raw_from_cookie' },
      body: {},
      headers: {},
      socket: {},
    } as unknown as Request;
    const res = makeRes();
    const next = makeNext();

    await authController.refresh(req, res, next);

    expect(mockedService.refreshTokens).toHaveBeenCalledWith(
      'raw_from_cookie',
      expect.anything(),
    );
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it('uses refresh token from body if no cookie', async () => {
    mockedService.refreshTokens.mockResolvedValue(mockTokens);

    const req = {
      cookies: {},
      body: { refreshToken: 'raw_from_body' },
      headers: {},
      socket: {},
    } as unknown as Request;
    const res = makeRes();
    const next = makeNext();

    await authController.refresh(req, res, next);

    expect(mockedService.refreshTokens).toHaveBeenCalledWith(
      'raw_from_body',
      expect.anything(),
    );
  });

  it('returns 401 if no refresh token provided anywhere', async () => {
    const req = {
      cookies: {},
      body: {},
      headers: {},
      socket: {},
    } as unknown as Request;
    const res = makeRes();
    const next = makeNext();

    await authController.refresh(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(mockedService.refreshTokens).not.toHaveBeenCalled();
  });
});

// ─── logout ───────────────────────────────────────────

describe('authController.logout', () => {
  beforeEach(() => vi.clearAllMocks());

  it('revokes token and clears cookie', async () => {
    mockedService.logout.mockResolvedValue(undefined);

    const req = {
      user: { id: 'user-uuid-1', email: 'user@example.com', roles: ['USER'] },
      cookies: { refreshToken: 'raw_token' },
      headers: {},
      socket: {},
    } as unknown as AuthenticatedRequest;
    const res = makeRes();
    const next = makeNext();

    await authController.logout(req, res, next);

    expect(mockedService.logout).toHaveBeenCalledWith(
      'user-uuid-1',
      'raw_token',
      expect.anything(),
    );
    expect(res.clearCookie).toHaveBeenCalledWith('refreshToken', expect.any(Object));
    expect(res.status).toHaveBeenCalledWith(200);
  });
});

// ─── forgotPassword ───────────────────────────────────

describe('authController.forgotPassword', () => {
  beforeEach(() => vi.clearAllMocks());

  it('always returns 200 (no email enumeration)', async () => {
    mockedService.forgotPassword.mockResolvedValue(undefined);

    const req = { body: { email: 'any@example.com' }, cookies: {}, headers: {}, socket: {} } as Request;
    const res = makeRes();
    const next = makeNext();

    await authController.forgotPassword(req, res, next);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ message: expect.any(String) }),
      }),
    );
  });
});

// ─── resetPassword ────────────────────────────────────

describe('authController.resetPassword', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns 200 on successful reset', async () => {
    mockedService.resetPassword.mockResolvedValue(undefined);

    const req = {
      body: { token: 'valid_token', password: 'New@Pass1', passwordConfirm: 'New@Pass1' },
      cookies: {},
      headers: {},
      socket: {},
    } as Request;
    const res = makeRes();
    const next = makeNext();

    await authController.resetPassword(req, res, next);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.clearCookie).toHaveBeenCalled();
  });
});

// ─── me ───────────────────────────────────────────────

describe('authController.me', () => {
  it('returns the authenticated user from req.user', async () => {
    const req = {
      user: mockUser,
      cookies: {},
      headers: {},
      socket: {},
    } as unknown as AuthenticatedRequest;
    const res = makeRes();
    const next = makeNext();

    await authController.me(req, res, next);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ data: mockUser }),
    );
  });
});

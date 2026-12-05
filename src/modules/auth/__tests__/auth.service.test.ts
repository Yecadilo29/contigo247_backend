import { describe, it, expect, vi, beforeEach, type MockedFunction } from 'vitest';
import { authService } from '../auth.service.js';
import { authRepository } from '../auth.repository.js';
import * as argon2 from 'argon2';
import {
  ConflictError,
  AuthenticationError,
  InternalServerError,
} from '../../../common/errors/AppError.js';

// ─── Mocks ────────────────────────────────────────────

vi.mock('../auth.repository.js');
vi.mock('../../middlewares/auditLogger.js', () => ({
  recordAudit: vi.fn(),
  getClientIp: vi.fn(() => '127.0.0.1'),
}));
vi.mock('../../../config/logger.js', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    fatal: vi.fn(),
  },
}));

const mockedRepo = authRepository as unknown as {
  [K in keyof typeof authRepository]: MockedFunction<typeof authRepository[K]>;
};

// ─── Helpers ──────────────────────────────────────────

function makeUser(overrides: Partial<ReturnType<typeof makeBaseUser>> = {}) {
  return { ...makeBaseUser(), ...overrides };
}

function makeBaseUser() {
  return {
    id: 'user-uuid-1',
    email: 'user@example.com',
    passwordHash: 'hashed_password',
    firstName: 'María',
    lastName: 'García',
    phone: null,
    status: 'ACTIVE' as const,
    emailVerifiedAt: null,
    lastLoginAt: null,
    failedLoginAttempts: 0,
    lockedUntil: null,
    createdAt: new Date('2024-01-01'),
    updatedAt: new Date('2024-01-01'),
    deletedAt: null,
    roles: [{ role: { name: 'USER' } }],
  };
}

function makeRefreshToken(overrides: object = {}) {
  return {
    id: 'token-uuid-1',
    userId: 'user-uuid-1',
    tokenHash: 'hashed_token',
    family: 'family-uuid-1',
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    revokedAt: null,
    createdAt: new Date(),
    ipAddress: null,
    userAgent: null,
    ...overrides,
  };
}

// ─── register ─────────────────────────────────────────

describe('authService.register', () => {
  const dto = {
    email: 'newuser@example.com',
    password: 'SecurePass@1',
    passwordConfirm: 'SecurePass@1',
    firstName: 'Juan',
    lastName: 'Pérez',
    acceptTerms: true as const,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates a new user and returns tokens', async () => {
    mockedRepo.findUserByEmail.mockResolvedValue(null);
    mockedRepo.findRoleByName.mockResolvedValue({ id: 'role-uuid', name: 'USER' });
    mockedRepo.createUser.mockResolvedValue(makeUser({ email: dto.email }));
    mockedRepo.recordConsent.mockResolvedValue(undefined);
    mockedRepo.createRefreshToken.mockResolvedValue(makeRefreshToken());

    const result = await authService.register(dto);

    expect(mockedRepo.createUser).toHaveBeenCalledOnce();
    expect(result.user.email).toBe(dto.email);
    expect(result.tokens.accessToken).toBeTruthy();
    expect(result.tokens.refreshToken).toBeTruthy();
  });

  it('throws ConflictError if email already exists', async () => {
    mockedRepo.findUserByEmail.mockResolvedValue(makeUser());

    await expect(authService.register(dto)).rejects.toThrow(ConflictError);
  });

  it('throws InternalServerError if USER role not found', async () => {
    mockedRepo.findUserByEmail.mockResolvedValue(null);
    mockedRepo.findRoleByName.mockResolvedValue(null);

    await expect(authService.register(dto)).rejects.toThrow(InternalServerError);
  });
});

// ─── login ────────────────────────────────────────────

describe('authService.login', () => {
  const dto = {
    email: 'user@example.com',
    password: 'SecurePass@1',
    rememberMe: false,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns tokens for valid credentials', async () => {
    const user = makeUser();
    mockedRepo.findUserByEmail.mockResolvedValue(user);
    mockedRepo.updateLastLogin.mockResolvedValue(undefined);
    mockedRepo.createRefreshToken.mockResolvedValue(makeRefreshToken());

    // Mock argon2.verify to return true
    vi.spyOn(argon2, 'verify').mockResolvedValue(true);

    const result = await authService.login(dto);

    expect(result.user.id).toBe(user.id);
    expect(result.tokens.accessToken).toBeTruthy();
    expect(mockedRepo.updateLastLogin).toHaveBeenCalledWith(user.id);
  });

  it('throws AuthenticationError for non-existent user', async () => {
    mockedRepo.findUserByEmail.mockResolvedValue(null);
    vi.spyOn(argon2, 'hash').mockResolvedValue('dummy_hash');

    await expect(authService.login(dto)).rejects.toThrow(AuthenticationError);
  });

  it('throws AuthenticationError for wrong password', async () => {
    mockedRepo.findUserByEmail.mockResolvedValue(makeUser());
    mockedRepo.incrementFailedLoginAttempts.mockResolvedValue(1);
    vi.spyOn(argon2, 'verify').mockResolvedValue(false);

    await expect(authService.login(dto)).rejects.toThrow(AuthenticationError);
  });

  it('locks account after 5 failed attempts', async () => {
    mockedRepo.findUserByEmail.mockResolvedValue(makeUser());
    mockedRepo.incrementFailedLoginAttempts.mockResolvedValue(5);
    mockedRepo.lockUserAccount.mockResolvedValue(undefined);
    vi.spyOn(argon2, 'verify').mockResolvedValue(false);

    await expect(authService.login(dto)).rejects.toThrow(AuthenticationError);
    expect(mockedRepo.lockUserAccount).toHaveBeenCalledOnce();
  });

  it('throws AuthenticationError if account is locked', async () => {
    const lockedUser = makeUser({ lockedUntil: new Date(Date.now() + 10 * 60 * 1000) });
    mockedRepo.findUserByEmail.mockResolvedValue(lockedUser);

    await expect(authService.login(dto)).rejects.toThrow(AuthenticationError);
  });

  it('throws AuthenticationError for suspended account', async () => {
    mockedRepo.findUserByEmail.mockResolvedValue(makeUser({ status: 'SUSPENDED' }));
    vi.spyOn(argon2, 'verify').mockResolvedValue(true);

    await expect(authService.login(dto)).rejects.toThrow(AuthenticationError);
  });

  it('throws AuthenticationError for inactive account', async () => {
    mockedRepo.findUserByEmail.mockResolvedValue(makeUser({ status: 'INACTIVE' }));
    vi.spyOn(argon2, 'verify').mockResolvedValue(true);

    await expect(authService.login(dto)).rejects.toThrow(AuthenticationError);
  });
});

// ─── refreshTokens ────────────────────────────────────

describe('authService.refreshTokens', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rotates the refresh token and returns new token pair', async () => {
    const user = makeUser();
    const storedToken = makeRefreshToken();

    mockedRepo.findRefreshTokenByHash.mockResolvedValue(storedToken);
    mockedRepo.findUserById.mockResolvedValue(user);
    mockedRepo.revokeRefreshToken.mockResolvedValue(undefined);
    mockedRepo.createRefreshToken.mockResolvedValue(makeRefreshToken({ tokenHash: 'new_hash' }));

    const result = await authService.refreshTokens('raw_valid_token');

    expect(result.accessToken).toBeTruthy();
    expect(result.refreshToken).toBeTruthy();
    expect(mockedRepo.revokeRefreshToken).toHaveBeenCalledWith(storedToken.id);
    expect(mockedRepo.createRefreshToken).toHaveBeenCalledOnce();
  });

  it('throws AuthenticationError for non-existent token', async () => {
    mockedRepo.findRefreshTokenByHash.mockResolvedValue(null);

    await expect(authService.refreshTokens('bad_token')).rejects.toThrow(
      AuthenticationError,
    );
  });

  it('revokes the entire family on token reuse (theft detection)', async () => {
    const revokedToken = makeRefreshToken({ revokedAt: new Date() });
    mockedRepo.findRefreshTokenByHash.mockResolvedValue(revokedToken);
    mockedRepo.revokeRefreshTokenFamily.mockResolvedValue(undefined);

    await expect(authService.refreshTokens('reused_token')).rejects.toThrow(
      AuthenticationError,
    );
    expect(mockedRepo.revokeRefreshTokenFamily).toHaveBeenCalledWith(revokedToken.family);
  });

  it('throws AuthenticationError for expired token', async () => {
    const expiredToken = makeRefreshToken({ expiresAt: new Date(Date.now() - 1000) });
    mockedRepo.findRefreshTokenByHash.mockResolvedValue(expiredToken);
    mockedRepo.revokeRefreshToken.mockResolvedValue(undefined);

    await expect(authService.refreshTokens('expired_token')).rejects.toThrow(
      AuthenticationError,
    );
  });
});

// ─── logout ───────────────────────────────────────────

describe('authService.logout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('revokes a specific refresh token', async () => {
    const stored = makeRefreshToken();
    mockedRepo.findRefreshTokenByHash.mockResolvedValue(stored);
    mockedRepo.revokeRefreshToken.mockResolvedValue(undefined);

    await authService.logout('user-uuid-1', 'raw_token');

    expect(mockedRepo.revokeRefreshToken).toHaveBeenCalledWith(stored.id);
  });

  it('revokes all tokens when no specific token provided', async () => {
    mockedRepo.revokeAllUserRefreshTokens.mockResolvedValue(undefined);

    await authService.logout('user-uuid-1', undefined);

    expect(mockedRepo.revokeAllUserRefreshTokens).toHaveBeenCalledWith('user-uuid-1');
  });

  it('does not revoke a token belonging to a different user', async () => {
    const otherUserToken = makeRefreshToken({ userId: 'other-user-id' });
    mockedRepo.findRefreshTokenByHash.mockResolvedValue(otherUserToken);

    await authService.logout('user-uuid-1', 'raw_token');

    expect(mockedRepo.revokeRefreshToken).not.toHaveBeenCalled();
  });
});

// ─── forgotPassword ───────────────────────────────────

describe('authService.forgotPassword', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates a reset token for existing users', async () => {
    mockedRepo.findUserByEmail.mockResolvedValue(makeUser());
    mockedRepo.createPasswordReset.mockResolvedValue({
      id: 'reset-id',
      userId: 'user-uuid-1',
      tokenHash: 'hash',
      expiresAt: new Date(),
      usedAt: null,
      createdAt: new Date(),
      ipAddress: null,
    });

    await authService.forgotPassword('user@example.com');

    expect(mockedRepo.createPasswordReset).toHaveBeenCalledOnce();
  });

  it('silently succeeds for non-existent email (prevents enumeration)', async () => {
    mockedRepo.findUserByEmail.mockResolvedValue(null);

    await expect(authService.forgotPassword('ghost@example.com')).resolves.toBeUndefined();
    expect(mockedRepo.createPasswordReset).not.toHaveBeenCalled();
  });

  it('silently succeeds for suspended users', async () => {
    mockedRepo.findUserByEmail.mockResolvedValue(makeUser({ status: 'SUSPENDED' }));

    await expect(authService.forgotPassword('user@example.com')).resolves.toBeUndefined();
    expect(mockedRepo.createPasswordReset).not.toHaveBeenCalled();
  });
});

// ─── resetPassword ────────────────────────────────────

describe('authService.resetPassword', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('resets the password for a valid token', async () => {
    const reset = {
      id: 'reset-id',
      userId: 'user-uuid-1',
      tokenHash: 'hash',
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      usedAt: null,
      createdAt: new Date(),
      ipAddress: null,
    };
    mockedRepo.findPasswordResetByHash.mockResolvedValue(reset);
    mockedRepo.updatePassword.mockResolvedValue(undefined);
    mockedRepo.markPasswordResetUsed.mockResolvedValue(undefined);
    mockedRepo.revokeAllUserRefreshTokens.mockResolvedValue(undefined);

    vi.spyOn(argon2, 'hash').mockResolvedValue('new_hash');

    await authService.resetPassword('raw_token', 'NewPass@1');

    expect(mockedRepo.updatePassword).toHaveBeenCalledWith(reset.userId, 'new_hash');
    expect(mockedRepo.markPasswordResetUsed).toHaveBeenCalledWith(reset.id);
    expect(mockedRepo.revokeAllUserRefreshTokens).toHaveBeenCalledWith(reset.userId);
  });

  it('throws BusinessRuleError for non-existent token', async () => {
    mockedRepo.findPasswordResetByHash.mockResolvedValue(null);

    await expect(authService.resetPassword('bad_token', 'NewPass@1')).rejects.toThrow(
      expect.objectContaining({ code: 'INVALID_RESET_TOKEN' }),
    );
  });

  it('throws BusinessRuleError for already-used token', async () => {
    mockedRepo.findPasswordResetByHash.mockResolvedValue({
      id: 'reset-id',
      userId: 'user-uuid-1',
      tokenHash: 'hash',
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      usedAt: new Date(),
      createdAt: new Date(),
      ipAddress: null,
    });

    await expect(authService.resetPassword('used_token', 'NewPass@1')).rejects.toThrow(
      expect.objectContaining({ code: 'INVALID_RESET_TOKEN' }),
    );
  });

  it('throws BusinessRuleError for expired token', async () => {
    mockedRepo.findPasswordResetByHash.mockResolvedValue({
      id: 'reset-id',
      userId: 'user-uuid-1',
      tokenHash: 'hash',
      expiresAt: new Date(Date.now() - 1000),
      usedAt: null,
      createdAt: new Date(),
      ipAddress: null,
    });

    await expect(authService.resetPassword('expired_token', 'NewPass@1')).rejects.toThrow(
      expect.objectContaining({ code: 'INVALID_RESET_TOKEN' }),
    );
  });
});

// ─── changePassword ───────────────────────────────────

describe('authService.changePassword', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('changes password when current password is correct', async () => {
    mockedRepo.findUserById.mockResolvedValue(makeUser());
    mockedRepo.updatePassword.mockResolvedValue(undefined);
    mockedRepo.revokeAllUserRefreshTokens.mockResolvedValue(undefined);

    vi.spyOn(argon2, 'verify').mockResolvedValue(true);
    vi.spyOn(argon2, 'hash').mockResolvedValue('new_hash');

    await authService.changePassword('user-uuid-1', 'OldPass@1', 'NewPass@2');

    expect(mockedRepo.updatePassword).toHaveBeenCalledWith('user-uuid-1', 'new_hash');
    expect(mockedRepo.revokeAllUserRefreshTokens).toHaveBeenCalledWith('user-uuid-1');
  });

  it('throws AuthenticationError for wrong current password', async () => {
    mockedRepo.findUserById.mockResolvedValue(makeUser());
    vi.spyOn(argon2, 'verify').mockResolvedValue(false);

    await expect(
      authService.changePassword('user-uuid-1', 'WrongPass@1', 'NewPass@2'),
    ).rejects.toThrow(AuthenticationError);
  });
});

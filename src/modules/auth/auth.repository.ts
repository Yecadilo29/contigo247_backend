import type { User, RefreshToken, PasswordReset, EmailVerification, UserStatus } from '@prisma/client';
import { prisma } from '../../config/database.js';

// ─── Types ────────────────────────────────────────────

export interface UserWithRoles extends User {
  roles: { role: { name: string } }[];
}

export interface CreateUserParams {
  email: string;
  passwordHash: string;
  firstName: string;
  lastName: string;
  phone?: string;
  roleId: string;
  status: UserStatus;
}

export interface CreateRefreshTokenParams {
  userId: string;
  tokenHash: string;
  family: string;
  expiresAt: Date;
  ipAddress?: string;
  userAgent?: string;
}

export interface CreateEmailVerificationParams {
  userId: string;
  tokenHash: string;
  expiresAt: Date;
}

export interface CreatePasswordResetParams {
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  ipAddress?: string;
}

// ─── Repository ───────────────────────────────────────

export const authRepository = {
  // ── Users ──────────────────────────────────────────

  async findUserByEmail(email: string): Promise<UserWithRoles | null> {
    return prisma.user.findUnique({
      where: { email: email.toLowerCase(), deletedAt: null },
      include: {
        roles: {
          select: {
            role: { select: { name: true } },
          },
        },
      },
    });
  },

  async findUserById(id: string): Promise<UserWithRoles | null> {
    return prisma.user.findUnique({
      where: { id, deletedAt: null },
      include: {
        roles: {
          select: {
            role: { select: { name: true } },
          },
        },
      },
    });
  },

  async createUser(params: CreateUserParams): Promise<UserWithRoles> {
    return prisma.user.create({
      data: {
        email: params.email.toLowerCase(),
        passwordHash: params.passwordHash,
        firstName: params.firstName,
        lastName: params.lastName,
        phone: params.phone,
        status: params.status,
        roles: {
          create: { roleId: params.roleId },
        },
      },
      include: {
        roles: {
          select: {
            role: { select: { name: true } },
          },
        },
      },
    });
  },

  async updateLastLogin(userId: string): Promise<void> {
    await prisma.user.update({
      where: { id: userId },
      data: {
        lastLoginAt: new Date(),
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });
  },

  async incrementFailedLoginAttempts(userId: string): Promise<number> {
    const updated = await prisma.user.update({
      where: { id: userId },
      data: {
        failedLoginAttempts: { increment: 1 },
      },
      select: { failedLoginAttempts: true },
    });
    return updated.failedLoginAttempts;
  },

  /** Locks the account and restarts the failure counter so the next window starts clean. */
  async lockUserAccount(userId: string, until: Date): Promise<void> {
    await prisma.user.update({
      where: { id: userId },
      data: { lockedUntil: until, failedLoginAttempts: 0 },
    });
  },

  /**
   * Marks the e-mail as verified. Only a PENDING_VERIFICATION account becomes ACTIVE:
   * a suspended or inactive account must never be re-enabled just by clicking a link.
   */
  async markEmailVerified(userId: string): Promise<void> {
    await prisma.$transaction([
      prisma.user.updateMany({
        where: { id: userId, status: 'PENDING_VERIFICATION' },
        data: { status: 'ACTIVE' },
      }),
      prisma.user.updateMany({
        where: { id: userId, emailVerifiedAt: null },
        data: { emailVerifiedAt: new Date() },
      }),
    ]);
  },

  async updatePassword(userId: string, passwordHash: string): Promise<void> {
    await prisma.user.update({
      where: { id: userId },
      data: { passwordHash },
    });
  },

  async findRoleByName(name: string): Promise<{ id: string; name: string } | null> {
    return prisma.role.findUnique({ where: { name: name as never } });
  },

  // ── Refresh Tokens ─────────────────────────────────

  async createRefreshToken(params: CreateRefreshTokenParams): Promise<RefreshToken> {
    return prisma.refreshToken.create({ data: params });
  },

  async findRefreshTokenByHash(tokenHash: string): Promise<RefreshToken | null> {
    return prisma.refreshToken.findUnique({
      where: { tokenHash },
    });
  },

  async revokeRefreshToken(id: string): Promise<void> {
    await prisma.refreshToken.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  },

  /**
   * Atomically claims a refresh token for rotation. Returns true only for the single
   * caller that flips revokedAt from null; concurrent callers get false.
   */
  async claimRefreshToken(id: string): Promise<boolean> {
    const result = await prisma.refreshToken.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return result.count === 1;
  },

  /**
   * Revoke all tokens in a family (detect token reuse / theft).
   */
  async revokeRefreshTokenFamily(family: string): Promise<void> {
    await prisma.refreshToken.updateMany({
      where: { family, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  },

  async revokeAllUserRefreshTokens(userId: string): Promise<void> {
    await prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  },

  /** Housekeeping: removes expired sessions and spent/expired one-time tokens. */
  async deleteExpiredTokens(): Promise<{ refresh: number; resets: number; verifications: number }> {
    const now = new Date();
    const [refresh, resets, verifications] = await prisma.$transaction([
      prisma.refreshToken.deleteMany({ where: { expiresAt: { lt: now } } }),
      prisma.passwordReset.deleteMany({ where: { expiresAt: { lt: now } } }),
      prisma.emailVerification.deleteMany({ where: { expiresAt: { lt: now } } }),
    ]);
    return { refresh: refresh.count, resets: resets.count, verifications: verifications.count };
  },

  // ── Password Resets ────────────────────────────────

  async createPasswordReset(params: CreatePasswordResetParams): Promise<PasswordReset> {
    // Invalidate any previous active resets for this user
    await prisma.passwordReset.updateMany({
      where: { userId: params.userId, usedAt: null },
      data: { usedAt: new Date() },
    });

    return prisma.passwordReset.create({ data: params });
  },

  /**
   * Completes a password reset atomically: consumes the single-use token, sets the new hash,
   * clears lockouts and revokes every session. Returns false if the token was already used/expired.
   */
  async completePasswordReset(params: {
    resetId: string;
    userId: string;
    passwordHash: string;
  }): Promise<boolean> {
    return prisma.$transaction(async (tx) => {
      const claimed = await tx.passwordReset.updateMany({
        where: { id: params.resetId, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() },
      });
      if (claimed.count !== 1) return false;

      await tx.user.update({
        where: { id: params.userId },
        data: { passwordHash: params.passwordHash, failedLoginAttempts: 0, lockedUntil: null },
      });
      await tx.refreshToken.updateMany({
        where: { userId: params.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return true;
    });
  },

  async findPasswordResetByHash(tokenHash: string): Promise<PasswordReset | null> {
    return prisma.passwordReset.findUnique({ where: { tokenHash } });
  },

  /** Returns true only for the caller that actually consumed the token (single use). */
  async markPasswordResetUsed(id: string): Promise<boolean> {
    const result = await prisma.passwordReset.updateMany({
      where: { id, usedAt: null },
      data: { usedAt: new Date() },
    });
    return result.count === 1;
  },

  // ── Email verification ─────────────────────────────

  async createEmailVerification(params: CreateEmailVerificationParams): Promise<EmailVerification> {
    // Only the latest link is valid
    await prisma.emailVerification.updateMany({
      where: { userId: params.userId, usedAt: null },
      data: { usedAt: new Date() },
    });
    return prisma.emailVerification.create({ data: params });
  },

  async latestEmailVerificationAt(userId: string): Promise<Date | null> {
    const latest = await prisma.emailVerification.findFirst({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    return latest?.createdAt ?? null;
  },

  async findEmailVerificationByHash(tokenHash: string): Promise<EmailVerification | null> {
    return prisma.emailVerification.findUnique({ where: { tokenHash } });
  },

  /** Returns true only for the caller that actually consumed the token. */
  async consumeEmailVerification(id: string): Promise<boolean> {
    const result = await prisma.emailVerification.updateMany({
      where: { id, usedAt: null },
      data: { usedAt: new Date() },
    });
    return result.count === 1;
  },

  // ── Consents ───────────────────────────────────────

  async recordConsent(params: {
    userId: string;
    type: string;
    version: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<void> {
    await prisma.consent.create({ data: params });
  },
};

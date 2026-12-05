import * as argon2 from 'argon2';
import { ensureUserFolders } from '../../common/storage/user-folders.js';
import { randomUUID as uuidv4 } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { env, isProduction } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { sendMail } from '../../config/mailer.js';
import {
  AppError,
  AuthenticationError,
  AuthorizationError,
  BusinessRuleError,
  ConflictError,
  InternalServerError,
  NotFoundError,
} from '../../common/errors/AppError.js';
import { recordAudit } from '../../middlewares/auditLogger.js';
import { getClientIp, getUserAgent } from '../../common/utils/request.js';
import {
  ACCESS_TTL_SECONDS,
  REFRESH_TTL_SECONDS,
  generateOpaqueToken,
  hashToken,
  signAccessToken,
} from '../../common/utils/tokens.js';
import { authRepository } from './auth.repository.js';
import type { UserWithRoles } from './auth.repository.js';
import {
  accountAlreadyExistsMessage,
  passwordResetMessage,
  verificationUrl,
  verifyEmailMessage,
} from './auth.emails.js';
import type {
  RegisterDtoType,
  LoginDtoType,
  LoginResponse,
  RegisterResult,
  TokenPair,
  AuthUserResponse,
} from './auth.dto.js';
import type { Request } from 'express';

// ─── Constants ────────────────────────────────────────

// OWASP-recommended argon2id profile (19 MiB, t=2, p=1): strong, and cheap enough that a burst of
// logins cannot exhaust the machine.
const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
};

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MINUTES = 15;
/** A refresh token revoked this recently was most likely rotated by a parallel request (two tabs). */
const REFRESH_REUSE_GRACE_MS = 10_000;
const VERIFICATION_RESEND_COOLDOWN_MS = 60_000;

// One message for "unknown e-mail", "wrong password" and "account temporarily locked": telling them apart would let
// anybody find out which e-mails have an account. The hint about the lock keeps a legitimate user from guessing.
const INVALID_CREDENTIALS =
  'Correo o contraseña incorrectos. Tras 5 intentos fallidos la cuenta se bloquea 15 minutos; si no recuerdas tu contraseña, usa «¿Olvidaste tu contraseña?».';

// ─── Helpers ─────────────────────────────────────────

let dummyHash: Promise<string> | undefined;

/** Spends the same time as a real password check so unknown e-mails cannot be told apart by latency. */
async function burnPasswordCheck(password: string): Promise<void> {
  dummyHash ??= argon2.hash('contigo247-timing-equalizer', ARGON2_OPTIONS);
  try {
    await argon2.verify(await dummyHash, password);
  } catch {
    /* result is irrelevant */
  }
}

export function mapUserToResponse(user: {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  status: string;
  emailVerifiedAt: Date | null;
  createdAt: Date;
  roles: { role: { name: string } }[];
}): AuthUserResponse {
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    phone: user.phone,
    status: user.status,
    roles: user.roles.map((ur) => ur.role.name),
    emailVerifiedAt: user.emailVerifiedAt?.toISOString() ?? null,
    createdAt: user.createdAt.toISOString(),
  };
}

async function issueRefreshToken(
  userId: string,
  family: string,
  req?: Pick<Request, 'ip' | 'socket' | 'headers'>,
): Promise<string> {
  const rawToken = generateOpaqueToken();

  await authRepository.createRefreshToken({
    userId,
    tokenHash: hashToken(rawToken),
    family,
    expiresAt: new Date(Date.now() + REFRESH_TTL_SECONDS * 1000),
    ipAddress: req ? getClientIp(req) : undefined,
    userAgent: req ? getUserAgent(req) : undefined,
  });

  return rawToken;
}

async function buildTokenPair(
  userId: string,
  req?: Pick<Request, 'ip' | 'socket' | 'headers'>,
): Promise<TokenPair> {
  return {
    accessToken: signAccessToken(userId),
    refreshToken: await issueRefreshToken(userId, uuidv4(), req),
    expiresIn: ACCESS_TTL_SECONDS,
  };
}

/** Creates a single-use e-mail verification token and mails it. Never throws. */
async function sendVerificationEmail(user: {
  id: string;
  email: string;
  firstName: string;
}): Promise<void> {
  try {
    const rawToken = generateOpaqueToken();
    await authRepository.createEmailVerification({
      userId: user.id,
      tokenHash: hashToken(rawToken),
      expiresAt: new Date(Date.now() + env.EMAIL_VERIFY_EXPIRES_HOURS * 60 * 60 * 1000),
    });

    const result = await sendMail(verifyEmailMessage(user.email, user.firstName, rawToken));
    if (!result.ok && !isProduction) {
      // Local development without a mail server: make the flow testable. NEVER done in production.
      logger.warn({ link: verificationUrl(rawToken) }, 'DEV ONLY — mail not delivered, verification link');
    }
  } catch (err) {
    logger.error({ err, userId: user.id }, 'Could not issue verification e-mail');
  }
}

// ─── Auth Service ─────────────────────────────────────

export const authService = {
  // ── Register ────────────────────────────────────────

  async register(dto: RegisterDtoType, req?: Request): Promise<RegisterResult> {
    const verificationRequired = env.EMAIL_VERIFICATION_REQUIRED;

    // Hash first so the response time is the same whether or not the e-mail is already registered
    const passwordHash = await argon2.hash(dto.password, ARGON2_OPTIONS);

    const existing = await authRepository.findUserByEmail(dto.email);
    if (existing) {
      if (!verificationRequired) {
        throw new ConflictError('Ya existe una cuenta con este correo');
      }
      // Do not reveal that the account exists: same response, and the owner is warned by e-mail
      void sendMail(accountAlreadyExistsMessage(existing.email, existing.firstName));
      return { requiresVerification: true };
    }

    const userRole = await authRepository.findRoleByName('USER');
    if (!userRole) {
      throw new InternalServerError('Rol por defecto no configurado');
    }

    let user: UserWithRoles;
    try {
      user = await authRepository.createUser({
        email: dto.email,
        passwordHash,
        firstName: dto.firstName,
        lastName: dto.lastName,
        phone: dto.phone,
        roleId: userRole.id,
        status: verificationRequired ? 'PENDING_VERIFICATION' : 'ACTIVE',
      });
    } catch (err) {
      // Two simultaneous registrations with the same e-mail
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        if (!verificationRequired) throw new ConflictError('Ya existe una cuenta con este correo');
        return { requiresVerification: true };
      }
      throw err;
    }

    // The user's storage folder and sub-folders (best effort, never blocks the sign-up)
    void ensureUserFolders(user.id);

    await authRepository.recordConsent({
      userId: user.id,
      type: 'TERMS_AND_CONDITIONS',
      version: '1.0',
      ipAddress: req ? getClientIp(req) : undefined,
      userAgent: req ? getUserAgent(req) : undefined,
    });

    recordAudit({
      userId: user.id,
      action: 'CREATE',
      resourceType: 'USER',
      resourceId: user.id,
      req,
    });

    logger.info({ userId: user.id }, 'New user registered');

    if (verificationRequired) {
      void sendVerificationEmail(user);
      return { requiresVerification: true };
    }

    // Development mode: the account is active immediately, sign the user in
    return {
      requiresVerification: false,
      user: mapUserToResponse(user),
      tokens: await buildTokenPair(user.id, req),
    };
  },

  // ── Login ────────────────────────────────────────────

  async login(dto: LoginDtoType, req?: Request): Promise<LoginResponse> {
    const user = await authRepository.findUserByEmail(dto.email);

    // Unknown e-mail, or a locked account: the answer is the same generic error as a wrong password.
    // (Revealing "locked" would confirm that the account exists.)
    if (!user || (user.lockedUntil && user.lockedUntil > new Date())) {
      await burnPasswordCheck(dto.password);
      throw new AuthenticationError(INVALID_CREDENTIALS);
    }

    let passwordValid = false;
    try {
      passwordValid = await argon2.verify(user.passwordHash, dto.password);
    } catch {
      passwordValid = false;
    }

    if (!passwordValid) {
      const attempts = await authRepository.incrementFailedLoginAttempts(user.id);

      recordAudit({
        userId: user.id,
        action: 'LOGIN_FAILED',
        resourceType: 'USER',
        resourceId: user.id,
        detail: { attempts },
        req,
      });

      if (attempts >= MAX_FAILED_ATTEMPTS) {
        const lockUntil = new Date(Date.now() + LOCK_DURATION_MINUTES * 60 * 1000);
        await authRepository.lockUserAccount(user.id, lockUntil);
        logger.warn({ userId: user.id }, 'Account locked after repeated failed logins');
      }

      throw new AuthenticationError(INVALID_CREDENTIALS);
    }

    // Status is only disclosed after the password was proven correct
    if (user.status === 'PENDING_VERIFICATION') {
      throw new AppError(
        'Debes confirmar tu correo electrónico antes de iniciar sesión',
        403,
        'EMAIL_NOT_VERIFIED',
      );
    }
    if (user.status === 'SUSPENDED') {
      throw new AuthorizationError('Tu cuenta está suspendida. Contacta a soporte.');
    }
    if (user.status !== 'ACTIVE') {
      throw new AuthorizationError('Tu cuenta está inactiva. Contacta a soporte.');
    }

    await authRepository.updateLastLogin(user.id);
    const tokens = await buildTokenPair(user.id, req);

    recordAudit({
      userId: user.id,
      action: 'LOGIN',
      resourceType: 'USER',
      resourceId: user.id,
      req,
    });

    logger.info({ userId: user.id }, 'User logged in');

    return { user: mapUserToResponse(user), tokens };
  },

  // ── Refresh Token ────────────────────────────────────

  async refreshTokens(rawRefreshToken: string, req?: Request): Promise<TokenPair> {
    const stored = await authRepository.findRefreshTokenByHash(hashToken(rawRefreshToken));

    if (!stored) {
      throw new AuthenticationError('Sesión inválida. Inicia sesión de nuevo.');
    }

    if (stored.revokedAt !== null) {
      // Revoked a moment ago → a parallel refresh (second tab) already rotated it. Not an attack.
      if (Date.now() - stored.revokedAt.getTime() < REFRESH_REUSE_GRACE_MS) {
        throw new AppError('La sesión se está renovando. Reintenta.', 401, 'REFRESH_IN_PROGRESS');
      }
      // Otherwise an old token is being replayed: assume theft and end the whole session chain
      logger.warn({ userId: stored.userId, family: stored.family }, 'Refresh token reuse detected');
      await authRepository.revokeRefreshTokenFamily(stored.family);
      throw new AuthenticationError('Tu sesión ya no es válida. Inicia sesión de nuevo.');
    }

    if (stored.expiresAt < new Date()) {
      await authRepository.revokeRefreshToken(stored.id);
      throw new AuthenticationError('Tu sesión expiró. Inicia sesión de nuevo.');
    }

    const user = await authRepository.findUserById(stored.userId);
    if (!user || user.status !== 'ACTIVE') {
      await authRepository.revokeRefreshTokenFamily(stored.family);
      throw new AuthenticationError('Tu cuenta no está activa');
    }

    // Rotation: exactly one concurrent caller wins the claim
    const claimed = await authRepository.claimRefreshToken(stored.id);
    if (!claimed) {
      throw new AppError('La sesión se está renovando. Reintenta.', 401, 'REFRESH_IN_PROGRESS');
    }

    return {
      accessToken: signAccessToken(user.id),
      refreshToken: await issueRefreshToken(user.id, stored.family, req),
      expiresIn: ACCESS_TTL_SECONDS,
    };
  },

  // ── Logout ────────────────────────────────────────────

  /** Ends the session identified by the refresh cookie. Works even when the access token expired. */
  async logout(rawRefreshToken: string | undefined, req?: Request): Promise<void> {
    if (!rawRefreshToken) return;

    const stored = await authRepository.findRefreshTokenByHash(hashToken(rawRefreshToken));
    if (!stored) return;

    await authRepository.revokeRefreshTokenFamily(stored.family);

    recordAudit({
      userId: stored.userId,
      action: 'LOGOUT',
      resourceType: 'USER',
      resourceId: stored.userId,
      req,
    });
  },

  async logoutAll(userId: string, req?: Request): Promise<void> {
    await authRepository.revokeAllUserRefreshTokens(userId);

    recordAudit({
      userId,
      action: 'LOGOUT',
      resourceType: 'USER',
      resourceId: userId,
      detail: { allDevices: true },
      req,
    });
  },

  // ── Profile ───────────────────────────────────────────

  async getProfile(userId: string): Promise<AuthUserResponse> {
    const user = await authRepository.findUserById(userId);
    if (!user) throw new NotFoundError('Usuario');
    return mapUserToResponse(user);
  },

  // ── Forgot Password ───────────────────────────────────

  /** Always resolves without revealing whether the e-mail has an account. */
  async forgotPassword(email: string, req?: Request): Promise<void> {
    try {
      const user = await authRepository.findUserByEmail(email);
      if (!user || user.status !== 'ACTIVE') return;

      const rawToken = generateOpaqueToken();
      await authRepository.createPasswordReset({
        userId: user.id,
        tokenHash: hashToken(rawToken),
        expiresAt: new Date(Date.now() + env.PASSWORD_RESET_EXPIRES_MINUTES * 60 * 1000),
        ipAddress: req ? getClientIp(req) : undefined,
      });

      const result = await sendMail(passwordResetMessage(user.email, user.firstName, rawToken));
      if (!result.ok && !isProduction) {
        logger.warn({ token: rawToken }, 'DEV ONLY — mail not delivered, password-reset token');
      }

      recordAudit({
        userId: user.id,
        action: 'PASSWORD_RESET',
        resourceType: 'USER',
        resourceId: user.id,
        detail: { stage: 'requested' },
        req,
      });
    } catch (err) {
      // Failures must look identical to success from the outside
      logger.error({ err }, 'Password reset request failed');
    }
  },

  // ── Reset Password ────────────────────────────────────

  async resetPassword(rawToken: string, newPassword: string, req?: Request): Promise<void> {
    const reset = await authRepository.findPasswordResetByHash(hashToken(rawToken));

    const invalid = new BusinessRuleError(
      'El enlace es inválido o ya venció. Solicita uno nuevo.',
      'INVALID_RESET_TOKEN',
    );
    if (!reset || reset.usedAt !== null || reset.expiresAt < new Date()) {
      throw invalid;
    }

    const passwordHash = await argon2.hash(newPassword, ARGON2_OPTIONS);
    const completed = await authRepository.completePasswordReset({
      resetId: reset.id,
      userId: reset.userId,
      passwordHash,
    });
    if (!completed) throw invalid;

    recordAudit({
      userId: reset.userId,
      action: 'PASSWORD_RESET',
      resourceType: 'USER',
      resourceId: reset.userId,
      detail: { stage: 'completed' },
      req,
    });

    logger.info({ userId: reset.userId }, 'Password reset completed');
  },

  // ── Change Password (authenticated) ──────────────────

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    req?: Request,
  ): Promise<void> {
    const user = await authRepository.findUserById(userId);
    if (!user) throw new NotFoundError('Usuario');

    let valid = false;
    try {
      valid = await argon2.verify(user.passwordHash, currentPassword);
    } catch {
      valid = false;
    }
    if (!valid) {
      throw new AuthenticationError('La contraseña actual es incorrecta');
    }

    const passwordHash = await argon2.hash(newPassword, ARGON2_OPTIONS);

    await authRepository.updatePassword(userId, passwordHash);
    await authRepository.revokeAllUserRefreshTokens(userId);

    recordAudit({
      userId,
      action: 'PASSWORD_CHANGE',
      resourceType: 'USER',
      resourceId: userId,
      req,
    });

    logger.info({ userId }, 'Password changed by user');
  },

  // ── Email Verification ────────────────────────────────

  /** Public "resend" action: silent when the e-mail is unknown or already verified. */
  async resendVerification(email: string): Promise<void> {
    try {
      const user = await authRepository.findUserByEmail(email);
      if (!user || user.status !== 'PENDING_VERIFICATION') return;

      const last = await authRepository.latestEmailVerificationAt(user.id);
      if (last && Date.now() - last.getTime() < VERIFICATION_RESEND_COOLDOWN_MS) return;

      await sendVerificationEmail(user);
    } catch (err) {
      logger.error({ err }, 'Resend verification failed');
    }
  },

  async verifyEmail(rawToken: string, req?: Request): Promise<void> {
    const invalid = new BusinessRuleError(
      'El enlace de verificación es inválido o ya venció.',
      'INVALID_VERIFY_TOKEN',
    );

    const verification = await authRepository.findEmailVerificationByHash(hashToken(rawToken));
    if (!verification || verification.usedAt !== null || verification.expiresAt < new Date()) {
      throw invalid;
    }

    const consumed = await authRepository.consumeEmailVerification(verification.id);
    if (!consumed) throw invalid;

    await authRepository.markEmailVerified(verification.userId);

    recordAudit({
      userId: verification.userId,
      action: 'EMAIL_VERIFY',
      resourceType: 'USER',
      resourceId: verification.userId,
      req,
    });

    logger.info({ userId: verification.userId }, 'Email verified');
  },

  // ── Maintenance ──────────────────────────────────────

  async cleanupExpiredTokens(): Promise<void> {
    const removed = await authRepository.deleteExpiredTokens();
    if (removed.refresh + removed.resets + removed.verifications > 0) {
      logger.info(removed, 'Expired auth tokens removed');
    }
  },
};

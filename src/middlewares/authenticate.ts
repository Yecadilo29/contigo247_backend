import type { Request, Response, NextFunction } from 'express';
import type { RoleName } from '@prisma/client';
import { prisma } from '../config/database.js';
import { AuthenticationError, AuthorizationError } from '../common/errors/AppError.js';
import type { AuthenticatedRequest } from '../common/types/index.js';
import { AccessTokenError, verifyAccessToken } from '../common/utils/tokens.js';

// ─── Core Authentication Middleware ───────────────────

/**
 * Validates the `Authorization: Bearer <jwt>` header and loads the user from the database.
 * Status and roles ALWAYS come from the DB, never from the token, so suspending a user or
 * changing a role takes effect immediately.
 */
export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const authHeader = req.headers.authorization;

    if (typeof authHeader !== 'string' || !/^Bearer\s+\S+$/i.test(authHeader)) {
      throw new AuthenticationError('Debes iniciar sesión para continuar');
    }

    const token = authHeader.replace(/^Bearer\s+/i, '');

    let userId: string;
    try {
      userId = verifyAccessToken(token).sub;
    } catch (err) {
      if (err instanceof AccessTokenError && err.reason === 'expired') {
        throw new AuthenticationError('Tu sesión expiró');
      }
      throw new AuthenticationError('Credenciales inválidas');
    }

    const user = await prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: {
        id: true,
        email: true,
        status: true,
        roles: { select: { role: { select: { name: true } } } },
      },
    });

    if (!user || user.status !== 'ACTIVE') {
      throw new AuthenticationError('Credenciales inválidas');
    }

    (req as AuthenticatedRequest).user = {
      id: user.id,
      email: user.email,
      roles: user.roles.map((ur: { role: { name: RoleName } }) => ur.role.name),
    };

    next();
  } catch (err) {
    next(err);
  }
}

// ─── Authorization Middleware Factory ─────────────────

export function authorize(...allowedRoles: RoleName[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const user = (req as Partial<AuthenticatedRequest>).user;
    if (!user) {
      return next(new AuthenticationError());
    }

    if (!user.roles.some((role) => allowedRoles.includes(role))) {
      // Do not list the required roles: that map is useful only to an attacker
      return next(new AuthorizationError());
    }

    next();
  };
}

// ─── Role Check Helpers ───────────────────────────────

export function hasRole(user: { roles: RoleName[] }, ...roles: RoleName[]): boolean {
  return user.roles.some((r) => roles.includes(r));
}

/**
 * Middleware: allows access if the user is the resource owner
 * OR has one of the specified roles (IDOR + authorization check).
 */
export function isOwnerOrHasRole(
  getOwnerId: (req: Request) => string | undefined,
  ...allowedRoles: RoleName[]
) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const user = (req as Partial<AuthenticatedRequest>).user;
    if (!user) {
      return next(new AuthenticationError());
    }

    if (getOwnerId(req) !== user.id && !hasRole(user, ...allowedRoles)) {
      return next(new AuthorizationError());
    }

    next();
  };
}

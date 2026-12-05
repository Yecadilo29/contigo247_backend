import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import { parseDurationSeconds } from './duration.js';

export const JWT_ISSUER = 'contigo247';
export const JWT_AUDIENCE = 'contigo247-api';
export const JWT_ALGORITHM = 'HS256' as const;

export const ACCESS_TTL_SECONDS = parseDurationSeconds(env.JWT_ACCESS_EXPIRES_IN);
export const REFRESH_TTL_SECONDS = parseDurationSeconds(env.JWT_REFRESH_EXPIRES_IN);

/** Signs a short-lived access token. It carries only the user id: roles are always read from the DB. */
export function signAccessToken(userId: string): string {
  return jwt.sign({}, env.JWT_ACCESS_SECRET, {
    algorithm: JWT_ALGORITHM,
    subject: userId,
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    expiresIn: ACCESS_TTL_SECONDS,
    jwtid: randomUUID(),
  });
}

export type AccessTokenFailure = 'expired' | 'invalid';

export class AccessTokenError extends Error {
  constructor(public readonly reason: AccessTokenFailure) {
    super(reason === 'expired' ? 'Access token expired' : 'Access token invalid');
  }
}

/**
 * Verifies signature, expiry, issuer and audience. The algorithm is pinned to HS256 so tokens
 * signed with `alg: none` or with a different algorithm family are rejected.
 */
export function verifyAccessToken(token: string): { sub: string } {
  let decoded: unknown;
  try {
    decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      algorithms: [JWT_ALGORITHM],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    throw new AccessTokenError(name === 'TokenExpiredError' ? 'expired' : 'invalid');
  }

  if (typeof decoded !== 'object' || decoded === null) throw new AccessTokenError('invalid');
  const sub = (decoded as { sub?: unknown }).sub;
  if (typeof sub !== 'string' || sub.length === 0) throw new AccessTokenError('invalid');
  return { sub };
}

/** 256 bits of randomness, URL-safe. Used for refresh, verification and reset tokens. */
export function generateOpaqueToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * Keyed hash (HMAC-SHA256) of an opaque token. Only the hash is stored, so a database leak does not
 * expose usable tokens; the server-side key makes offline guessing against the hashes pointless too.
 */
export function hashToken(rawToken: string): string {
  return createHmac('sha256', env.JWT_REFRESH_SECRET).update(rawToken).digest('hex');
}

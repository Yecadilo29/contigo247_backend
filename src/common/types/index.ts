import type { Request } from 'express';
import type { RoleName } from '@prisma/client';

// ─── API Response Types ───────────────────────────────

export interface ApiResponse<T = unknown> {
  success: true;
  data: T;
  meta?: PaginationMeta;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

// ─── Pagination ───────────────────────────────────────

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface PaginationParams {
  page: number;
  limit: number;
  skip: number;
}

/** Page selection accepted by repositories (they derive `skip` themselves). */
export interface PageQuery {
  page?: number;
  limit?: number;
}

// ─── Auth Types ───────────────────────────────────────

export interface AuthenticatedUser {
  id: string;
  email: string;
  roles: RoleName[];
}

/**
 * Request after the `authenticate` middleware ran. Handlers are only mounted behind it,
 * so `user` is always present there.
 */
export interface AuthenticatedRequest extends Request {
  user: AuthenticatedUser;
}

// ─── JWT Payload ──────────────────────────────────────

export interface JwtAccessPayload {
  sub: string;      // userId (no personal data is stored in the token)
  jti?: string;     // token id (optional)
  iat?: number;
  exp?: number;
}

export interface JwtRefreshPayload {
  sub: string;      // userId
  family: string;   // refresh token family for rotation detection
  jti: string;      // unique token id → stored as tokenHash
  iat?: number;
  exp?: number;
}

// ─── Helpers ─────────────────────────────────────────

export function ok<T>(data: T, meta?: PaginationMeta): ApiResponse<T> {
  return meta ? { success: true, data, meta } : { success: true, data };
}

/** Wraps a page of results with its pagination metadata. */
export function okPage<T>(items: T[], total: number, page: number, limit: number): ApiResponse<T[]> {
  return ok(items, buildPaginationMeta(page, limit, total));
}

export function noContent(): { success: true; data: null } {
  return { success: true, data: null };
}

export function parsePagination(query: Record<string, unknown>): PaginationParams {
  const rawPage = Number(query['page'] ?? 1);
  const rawLimit = Number(query['limit'] ?? 20);

  const page = Number.isFinite(rawPage) && rawPage > 0 ? Math.floor(rawPage) : 1;
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 100) : 20;
  const skip = (page - 1) * limit;

  return { page, limit, skip };
}

export function buildPaginationMeta(page: number, limit: number, total: number): PaginationMeta {
  const totalPages = Math.ceil(total / limit);
  return {
    page,
    limit,
    total,
    totalPages,
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1,
  };
}

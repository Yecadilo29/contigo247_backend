import type { Request, Response, NextFunction } from 'express';
import type { AuditAction } from '@prisma/client';
import { prisma } from '../config/database.js';
import { logger } from '../config/logger.js';
import type { AuthenticatedRequest } from '../common/types/index.js';
import { getClientIp, getUserAgent } from '../common/utils/request.js';

export { getClientIp } from '../common/utils/request.js';

const SENSITIVE_FIELDS = new Set([
  'password',
  'passwordHash',
  'passwordConfirm',
  'currentPassword',
  'newPassword',
  'newPasswordConfirm',
  'token',
  'accessToken',
  'refreshToken',
  'tokenHash',
  'authorization',
  'cookie',
]);

const MAX_DEPTH = 5;

export function sanitizeAuditDetail(data: unknown, depth = 0): unknown {
  if (typeof data !== 'object' || data === null) return data;
  if (depth >= MAX_DEPTH) return '[TRUNCATED]';

  if (Array.isArray(data)) {
    return data.map((item) => sanitizeAuditDetail(item, depth + 1));
  }

  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    sanitized[key] = SENSITIVE_FIELDS.has(key) ? '[REDACTED]' : sanitizeAuditDetail(value, depth + 1);
  }
  return sanitized;
}

export interface AuditParams {
  userId?: string;
  action: AuditAction;
  /** Kind of record affected, e.g. "USER", "Request", "Document" */
  resourceType?: string;
  resourceId?: string;
  detail?: Record<string, unknown>;
  /** When given, IP address and user agent are recorded and `userId` defaults to the signed-in user */
  req?: Request;
}

/**
 * Records an audit-log entry — fire-and-forget.
 * Never throws and never delays the request: errors are only logged.
 */
export function recordAudit(params: AuditParams): void {
  const { userId, action, resourceType, resourceId, detail, req } = params;
  const actorId = userId ?? (req as Partial<AuthenticatedRequest> | undefined)?.user?.id;

  setImmediate(() => {
    prisma.auditLog
      .create({
        data: {
          userId: actorId,
          action,
          resourceType,
          resourceId,
          ipAddress: req ? getClientIp(req) : undefined,
          userAgent: req ? getUserAgent(req) : undefined,
          detail: detail ? (sanitizeAuditDetail(detail) as object) : undefined,
        },
      })
      .catch((err: unknown) => {
        logger.error({ err, action, resourceType }, 'Failed to write audit log');
      });
  });
}

/** Middleware: logs every access to the admin area. */
export function auditAdminAccess(req: Request, _res: Response, next: NextFunction): void {
  recordAudit({
    action: 'ADMIN_ACCESS',
    resourceType: 'ADMIN_AREA',
    resourceId: req.path,
    detail: { method: req.method },
    req,
  });
  next();
}

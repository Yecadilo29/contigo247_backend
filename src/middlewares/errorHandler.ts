import type { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { Prisma } from '@prisma/client';
import { AppError } from '../common/errors/AppError.js';
import { logger } from '../config/logger.js';
import { isProduction } from '../config/env.js';
import type { ApiErrorResponse } from '../common/types/index.js';

function send(res: Response, status: number, code: string, message: string, details?: unknown): void {
  const response: ApiErrorResponse = {
    success: false,
    error: { code, message, ...(details !== undefined ? { details } : {}) },
  };
  res.status(status).json(response);
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _next: NextFunction,
): void {
  // Headers already sent: delegate to Node's default handling (closes the connection)
  if (res.headersSent) {
    logger.error({ err, path: req.path }, 'Error after headers were sent');
    res.end();
    return;
  }

  // ── Zod validation errors ────────────────────────────
  if (err instanceof ZodError) {
    const details = err.errors.map((e) => ({
      field: e.path.join('.'),
      message: e.message,
      code: e.code,
    }));
    logger.info({ path: req.path, details }, 'Validation error');
    send(res, 400, 'VALIDATION_ERROR', 'Los datos enviados no son válidos', details);
    return;
  }

  // ── Operational AppErrors ────────────────────────────
  if (err instanceof AppError && err.isOperational) {
    logger.info({ code: err.code, statusCode: err.statusCode, path: req.path }, err.message);
    const details = 'details' in err ? (err as AppError & { details?: unknown }).details : undefined;
    send(res, err.statusCode, err.code, err.message, details);
    return;
  }

  // ── Body-parser errors (malformed JSON, payload too large) ──
  if (typeof err === 'object' && err !== null && 'type' in err) {
    const type = String((err as { type: unknown }).type);
    if (type === 'entity.parse.failed') {
      send(res, 400, 'INVALID_JSON', 'El cuerpo de la solicitud no es un JSON válido');
      return;
    }
    if (type === 'entity.too.large') {
      send(res, 413, 'PAYLOAD_TOO_LARGE', 'El cuerpo de la solicitud es demasiado grande');
      return;
    }
    if (type === 'encoding.unsupported' || type === 'charset.unsupported') {
      send(res, 415, 'UNSUPPORTED_MEDIA_TYPE', 'Codificación no soportada');
      return;
    }
  }

  // ── Prisma known errors ──────────────────────────────
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      const fields = (err.meta?.['target'] as string[]) ?? [];
      logger.info({ fields, path: req.path }, 'Unique constraint violation');
      send(res, 409, 'CONFLICT', 'Ya existe un registro con estos datos', !isProduction ? { fields } : undefined);
      return;
    }
    if (err.code === 'P2025') {
      send(res, 404, 'NOT_FOUND', 'Registro no encontrado');
      return;
    }
  }

  // ── Unknown / non-operational errors: never leak internals ──
  logger.error(
    {
      error: err instanceof Error ? err.message : 'Unknown error',
      stack: err instanceof Error ? err.stack : undefined,
      path: req.path,
      method: req.method,
    },
    'Unhandled error',
  );
  send(res, 500, 'INTERNAL_SERVER_ERROR', 'Ocurrió un error inesperado. Inténtalo de nuevo más tarde.');
}

export function notFoundHandler(req: Request, res: Response): void {
  // The path is intentionally not echoed back (avoids reflecting attacker-controlled text)
  send(res, 404, 'NOT_FOUND', `Ruta no encontrada: ${req.method}`);
}

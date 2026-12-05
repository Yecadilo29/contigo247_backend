import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { ValidationError } from '../errors/AppError.js';

const uuid = z.string().uuid();

/**
 * `router.param('id', uuidParam)` — rejects malformed identifiers with a 400 before any handler or
 * database query runs (also keeps junk out of the logs and query planner).
 */
export function uuidParam(_req: Request, _res: Response, next: NextFunction, value: string): void {
  if (!uuid.safeParse(value).success) {
    next(new ValidationError('Identificador inválido'));
    return;
  }
  next();
}

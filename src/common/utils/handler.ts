import type { Request, Response, NextFunction, RequestHandler } from 'express';
import type { AuthenticatedRequest } from '../types/index.js';

type AuthedHandler = (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
) => Promise<void> | void;

/**
 * Adapts a controller that needs `req.user` to Express's `RequestHandler` signature.
 * Only mount the result behind the `authenticate` middleware; if `user` is somehow missing
 * the request is rejected instead of crashing on `undefined`.
 */
export function authed(handler: AuthedHandler): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!(req as Partial<AuthenticatedRequest>).user) {
      next(Object.assign(new Error('Unauthenticated'), { type: 'unauthenticated' }));
      return;
    }
    Promise.resolve(handler(req as AuthenticatedRequest, res, next)).catch(next);
  };
}

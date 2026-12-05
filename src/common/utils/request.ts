import type { Request } from 'express';

/**
 * Real client address. With `trust proxy` configured (TRUST_PROXY=n) Express resolves
 * X-Forwarded-For safely by counting only the n trusted hops; the header is NEVER read directly,
 * so a client cannot spoof its address by sending its own X-Forwarded-For.
 */
export function getClientIp(req: Pick<Request, 'ip' | 'socket'>): string {
  return req.ip ?? req.socket.remoteAddress ?? 'unknown';
}

export function getUserAgent(req: Pick<Request, 'headers'>): string | undefined {
  const ua = req.headers['user-agent'];
  return typeof ua === 'string' ? ua.slice(0, 300) : undefined;
}

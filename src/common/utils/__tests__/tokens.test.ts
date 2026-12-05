import { describe, it, expect } from 'vitest';
import { createHmac } from 'node:crypto';
import jwt from 'jsonwebtoken';
import {
  signAccessToken,
  verifyAccessToken,
  generateOpaqueToken,
  hashToken,
  AccessTokenError,
  JWT_ISSUER,
  JWT_AUDIENCE,
} from '../tokens.js';

const USER = '3f2c1d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const SECRET = process.env['JWT_ACCESS_SECRET'] as string;
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');

function reason(token: string): string | undefined {
  try {
    verifyAccessToken(token);
    return undefined;
  } catch (e) {
    return e instanceof AccessTokenError ? e.reason : 'other';
  }
}

describe('access tokens', () => {
  it('round-trips and carries only the subject (roles are never trusted from the token)', () => {
    const token = signAccessToken(USER);
    expect(verifyAccessToken(token).sub).toBe(USER);
    const payload = jwt.decode(token) as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(['aud', 'exp', 'iat', 'iss', 'jti', 'sub']);
  });

  it('rejects "alg: none" tokens', () => {
    const forged = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: USER, iss: JWT_ISSUER, aud: JWT_AUDIENCE, exp: 9999999999 })}.`;
    expect(reason(forged)).toBe('invalid');
  });

  it('rejects tokens signed with another HMAC algorithm (HS512) or another secret', () => {
    const hs512 = jwt.sign({}, SECRET, { algorithm: 'HS512', subject: USER, issuer: JWT_ISSUER, audience: JWT_AUDIENCE, expiresIn: 60 });
    expect(reason(hs512)).toBe('invalid');
    const wrongKey = jwt.sign({}, 'another-secret-another-secret-another-secret', { algorithm: 'HS256', subject: USER, issuer: JWT_ISSUER, audience: JWT_AUDIENCE, expiresIn: 60 });
    expect(reason(wrongKey)).toBe('invalid');
  });

  it('rejects wrong issuer / audience (a token for another service)', () => {
    const base = { algorithm: 'HS256' as const, subject: USER, expiresIn: 60 };
    expect(reason(jwt.sign({}, SECRET, { ...base, issuer: 'evil', audience: JWT_AUDIENCE }))).toBe('invalid');
    expect(reason(jwt.sign({}, SECRET, { ...base, issuer: JWT_ISSUER, audience: 'other-api' }))).toBe('invalid');
  });

  it('reports expired tokens distinctly and rejects tampering and garbage', () => {
    const expired = jwt.sign({}, SECRET, { algorithm: 'HS256', subject: USER, issuer: JWT_ISSUER, audience: JWT_AUDIENCE, expiresIn: -10 });
    expect(reason(expired)).toBe('expired');

    const [h, , s] = signAccessToken(USER).split('.');
    const swapped = `${h}.${b64({ sub: 'attacker', iss: JWT_ISSUER, aud: JWT_AUDIENCE, exp: 9999999999 })}.${s}`;
    expect(reason(swapped)).toBe('invalid');

    for (const junk of ['', 'abc', 'a.b.c', 'Bearer x', '....']) expect(reason(junk)).toBe('invalid');
  });

  it('rejects a validly signed token without a subject', () => {
    const noSub = jwt.sign({}, SECRET, { algorithm: 'HS256', issuer: JWT_ISSUER, audience: JWT_AUDIENCE, expiresIn: 60 });
    expect(reason(noSub)).toBe('invalid');
  });
});

describe('opaque tokens (refresh / verification / reset)', () => {
  it('are 256-bit, URL-safe and unique', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const t = generateOpaqueToken();
      expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
      seen.add(t);
    }
    expect(seen.size).toBe(500);
  });

  it('are stored as a keyed HMAC, never in clear text', () => {
    const raw = generateOpaqueToken();
    const hashed = hashToken(raw);
    expect(hashed).toMatch(/^[0-9a-f]{64}$/);
    expect(hashed).not.toContain(raw);
    expect(hashToken(raw)).toBe(hashed);
    // keyed: a plain SHA-256 / HMAC with a different key must not match
    expect(createHmac('sha256', 'other-key').update(raw).digest('hex')).not.toBe(hashed);
  });
});

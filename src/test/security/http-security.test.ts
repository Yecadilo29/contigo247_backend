import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

// No real database: only the lookup done by the authentication middleware is simulated.
const findFirst = vi.fn();
vi.mock('../../config/database.js', () => ({
  prisma: { user: { findFirst: (...a: unknown[]) => findFirst(...a) }, $queryRaw: vi.fn().mockResolvedValue([1]) },
  connectDatabase: vi.fn(),
  disconnectDatabase: vi.fn(),
}));

import { createApp } from '../../app.js';
import { signAccessToken, JWT_ISSUER, JWT_AUDIENCE } from '../../common/utils/tokens.js';

const app = createApp();
const API = '/api/v1';
const ORIGIN = 'http://localhost:3000';
const USER_ID = '3f2c1d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f';

function actAs(roles: string[], status = 'ACTIVE') {
  findFirst.mockResolvedValue({
    id: USER_ID,
    email: 'tester@contigo247.local',
    status,
    roles: roles.map((name) => ({ role: { name } })),
  });
  return { Authorization: `Bearer ${signAccessToken(USER_ID)}` };
}

beforeEach(() => {
  findFirst.mockReset();
});

describe('response headers', () => {
  it('sends hardened headers and never reveals the framework', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' }); // no version, uptime, env or service details
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['permissions-policy']).toContain('camera=()');
    expect(res.headers['etag']).toBeUndefined();
  });

  it('marks every API response as non-cacheable (personal and health data)', async () => {
    const res = await request(app).get(`${API}/requests`);
    expect(res.headers['cache-control']).toContain('no-store');
  });

  it('replaces a malicious X-Request-ID instead of echoing it', async () => {
    const res = await request(app).get('/health').set('X-Request-ID', 'x<script>alert(1)</script>');
    expect(res.headers['x-request-id']).toMatch(/^[A-Za-z0-9._-]{8,64}$/);
    expect(res.headers['x-request-id']).not.toContain('script');
  });
});

describe('error handling', () => {
  it('returns a generic 404 that does not echo the requested path', async () => {
    const res = await request(app).get(`${API}/<script>alert(1)</script>`);
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain('script');
    expect(res.body.success).toBe(false);
  });

  it('answers malformed JSON with 400, and oversized JSON with 413', async () => {
    const bad = await request(app).post(`${API}/auth/login`).set('Content-Type', 'application/json').send('{"email":');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('INVALID_JSON');

    const big = await request(app)
      .post(`${API}/auth/login`)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ email: 'a@b.co', password: 'x'.repeat(200_000) }));
    expect(big.status).toBe(413);
  });

  it('never leaks stack traces, SQL or file paths', async () => {
    const responses = await Promise.all([
      request(app).get(`${API}/requests/not-a-uuid`).set(actAs(['USER'])),
      request(app).post(`${API}/auth/login`).send({ email: { $ne: null }, password: { $ne: null } }),
      request(app).post(`${API}/auth/register`).send({}),
    ]);
    for (const res of responses) {
      const text = JSON.stringify(res.body);
      expect(text).not.toMatch(/stack|node_modules|prisma|SELECT |at \w+ \(|\/home\//i);
    }
  });
});

describe('CORS and cross-site request protection', () => {
  it('allows the configured origin with credentials', async () => {
    const res = await request(app).get('/health').set('Origin', ORIGIN);
    expect(res.headers['access-control-allow-origin']).toBe(ORIGIN);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('gives an unknown origin no CORS headers (and no server error)', async () => {
    const res = await request(app).get('/health').set('Origin', 'https://evil.example');
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('does not approve a preflight from an unknown origin', async () => {
    const res = await request(app)
      .options(`${API}/requests`)
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'POST');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('rejects state-changing requests that come from another origin or site', async () => {
    const fromEvil = await request(app).post(`${API}/auth/login`).set('Origin', 'https://evil.example').send({});
    expect(fromEvil.status).toBe(403);

    const crossSite = await request(app).post(`${API}/auth/login`).set('Sec-Fetch-Site', 'cross-site').send({});
    expect(crossSite.status).toBe(403);

    const sameOrigin = await request(app).post(`${API}/auth/login`).set('Origin', ORIGIN).send({});
    expect(sameOrigin.status).not.toBe(403); // reaches validation instead
  });
});

describe('authentication', () => {
  const protectedGets = [
    '/users/me', '/auth/me', '/requests', '/documents', '/appointments', '/beneficiaries',
    '/reminders', '/notifications', '/advisor/requests', '/admin/audit-logs', '/users',
  ];

  it.each(protectedGets)('GET %s requires a token', async (path) => {
    const res = await request(app).get(`${API}${path}`);
    expect(res.status).toBe(401);
  });

  it('rejects garbage, wrong-scheme, expired and forged tokens', async () => {
    const SECRET = process.env['JWT_ACCESS_SECRET'] as string;
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const none = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: USER_ID, iss: JWT_ISSUER, aud: JWT_AUDIENCE, exp: 9999999999 })}.`;
    const expired = jwt.sign({}, SECRET, { algorithm: 'HS256', subject: USER_ID, issuer: JWT_ISSUER, audience: JWT_AUDIENCE, expiresIn: -60 });
    const wrongKey = jwt.sign({}, 'x'.repeat(40), { algorithm: 'HS256', subject: USER_ID, issuer: JWT_ISSUER, audience: JWT_AUDIENCE, expiresIn: 60 });
    findFirst.mockResolvedValue({ id: USER_ID, email: 'a@b.co', status: 'ACTIVE', roles: [{ role: { name: 'SUPER_ADMIN' } }] });

    for (const header of ['Bearer', 'Bearer not-a-jwt', `Basic ${signAccessToken(USER_ID)}`, `Bearer ${none}`, `Bearer ${expired}`, `Bearer ${wrongKey}`]) {
      const res = await request(app).get(`${API}/admin/audit-logs`).set('Authorization', header);
      expect(res.status).toBe(401);
    }
    expect(findFirst).not.toHaveBeenCalled(); // forged tokens never even reach the database
  });

  it('rejects a valid token when the account is suspended or deleted (effective immediately)', async () => {
    const suspended = actAs(['USER'], 'SUSPENDED');
    expect((await request(app).get(`${API}/requests`).set(suspended)).status).toBe(401);

    findFirst.mockResolvedValue(null);
    expect((await request(app).get(`${API}/requests`).set({ Authorization: `Bearer ${signAccessToken(USER_ID)}` })).status).toBe(401);
  });
});

describe('authorization (role-based access)', () => {
  it('blocks regular users from admin and advisor areas', async () => {
    const h = actAs(['USER']);
    for (const path of ['/admin/audit-logs', '/admin/categories', '/advisor/requests', '/users']) {
      expect((await request(app).get(`${API}${path}`).set(h)).status).toBe(403);
    }
  });

  it('blocks advisors from the admin area', async () => {
    const h = actAs(['ADVISOR']);
    expect((await request(app).get(`${API}/admin/audit-logs`).set(h)).status).toBe(403);
    expect((await request(app).patch(`${API}/users/${USER_ID}/status`).set(h).send({ status: 'ACTIVE' })).status).toBe(403);
  });

  it('prevents users from managing roles, statuses or deleting accounts', async () => {
    const h = actAs(['USER']);
    expect((await request(app).post(`${API}/users/${USER_ID}/roles`).set(h).send({ role: 'SUPER_ADMIN' })).status).toBe(403);
    expect((await request(app).patch(`${API}/users/${USER_ID}/status`).set(h).send({ status: 'ACTIVE' })).status).toBe(403);
    expect((await request(app).delete(`${API}/users/${USER_ID}`).set(h)).status).toBe(403);
  });

  it('rejects malformed identifiers before touching the database', async () => {
    const h = actAs(['USER']);
    findFirst.mockClear();
    for (const bad of ['1', "1'--", '..%2f..%2fetc%2fpasswd', 'undefined']) {
      expect((await request(app).get(`${API}/requests/${bad}`).set(h)).status).toBe(400);
    }
  });
});

describe('login input handling', () => {
  it('rejects NoSQL/JSON-operator style payloads as validation errors', async () => {
    const res = await request(app).post(`${API}/auth/login`).send({ email: { $gt: '' }, password: { $gt: '' } });
    expect(res.status).toBe(400);
  });

  it('does not set cookies or tokens on a failed validation', async () => {
    const res = await request(app).post(`${API}/auth/login`).send({ email: 'nope' });
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain('accessToken');
  });
});

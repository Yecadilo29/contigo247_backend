import { beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';

type Limiters = typeof import('../rateLimiter.js');
let rl: Limiters;
let app: express.Express;

beforeAll(async () => {
  // The limiters are skipped under NODE_ENV=test unless a test opts in — set it BEFORE the module is loaded
  process.env['ENABLE_RATE_LIMIT_IN_TESTS'] = 'true';
  rl = await import('../rateLimiter.js');

  app = express();
  app.use(express.json());
  app.use('/api', rl.generalLimiter);
  app.post('/api/register', rl.registerLimiter, (req, res) => res.status(req.body.bad ? 400 : 201).json({}));
  app.post('/api/login', rl.loginIpLimiter, rl.loginAccountLimiter, (req, res) =>
    res.status(req.body.password === 'right' ? 200 : 401).json({}),
  );
  app.post('/api/forgot', rl.forgotPasswordLimiter, (_req, res) => res.status(200).json({}));
  app.post('/api/refresh', rl.refreshLimiter, (req, res) => res.status(req.body.cookie ? 200 : 401).json({}));
  app.post('/api/auth/refresh', (_req, res) => res.json({}));
});

const post = (url: string, body: object = {}) => request(app).post(url).send(body);

describe('rate limiting', () => {
  it('does not count invalid sign-ups, so the first real registration always works', async () => {
    for (let i = 0; i < 40; i += 1) await post('/api/register', { bad: true });
    expect((await post('/api/register')).status).toBe(201);
  });

  it('gives every endpoint its own counter', async () => {
    for (let i = 0; i < 5; i += 1) await post('/api/forgot', { email: 'same@ip.co' });
    // 5 forgot-password requests used up THAT bucket only
    expect((await post('/api/forgot', { email: 'same@ip.co' })).status).toBe(429);
    expect((await post('/api/register')).status).toBe(201);
  });

  it('never counts successful logins, and throttles one account without touching the others', async () => {
    for (let i = 0; i < 60; i += 1) await post('/api/login', { email: 'ok@x.co', password: 'right' });
    expect((await post('/api/login', { email: 'ok@x.co', password: 'bad' })).status).toBe(401);

    for (let i = 0; i < 10; i += 1) await post('/api/login', { email: 'victim@x.co', password: 'bad' });
    const blocked = await post('/api/login', { email: 'VICTIM@x.co', password: 'right' });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(blocked.body.error.message).toMatch(/Inténtalo de nuevo en \d+ (segundos?|minutos?|horas?)/);

    expect((await post('/api/login', { email: 'other@x.co', password: 'right' })).status).toBe(200);
  });

  it('lets successful token refreshes through but caps failed ones', async () => {
    for (let i = 0; i < 100; i += 1) await post('/api/refresh', { cookie: true });
    expect((await post('/api/refresh', { cookie: true })).status).toBe(200);
    for (let i = 0; i < 60; i += 1) await post('/api/refresh', {});
    expect((await post('/api/refresh', {})).status).toBe(429);
  });

  it('does not count CORS preflights or the refresh path in the general bucket', async () => {
    for (let i = 0; i < 700; i += 1) await request(app).options('/api/x');
    expect((await post('/api/auth/refresh')).status).toBe(200);
  });
});

describe('waitText', () => {
  it('rounds up to the unit the user understands', async () => {
    const { waitText } = await import('../rateLimiter.js');
    const now = 1_000_000;
    expect(waitText(new Date(now + 30_000), now)).toBe('30 segundos');
    expect(waitText(new Date(now + 61_000), now)).toBe('2 minutos');
    expect(waitText(new Date(now + 60_000), now)).toBe('1 minuto');
    expect(waitText(new Date(now + 3_600_000), now)).toBe('1 hora');
    expect(waitText(undefined, now)).toBe('unos minutos');
  });
});

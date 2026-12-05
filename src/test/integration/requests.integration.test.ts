/**
 * Requests Integration Tests
 * ──────────────────────────
 * Tests the HTTP layer for the requests module.
 * Auth middleware is mocked via JWT verification stub.
 * Service layer is mocked to isolate HTTP concerns.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from '../../app.js';

// ─── Mock JWT verify so we can inject arbitrary user context ──────────────

vi.mock('jsonwebtoken', () => ({
  default: {
    verify: vi.fn(),
    sign: vi.fn(() => 'signed-token'),
  },
}));

import jwt from 'jsonwebtoken';

vi.mock('../../modules/requests/requests.service.js', () => ({
  requestsService: {
    create: vi.fn(),
    list: vi.fn(),
    getById: vi.fn(),
    update: vi.fn(),
    transition: vi.fn(),
    addComment: vi.fn(),
  },
}));

import { requestsService } from '../../modules/requests/requests.service.js';

const mockedJwt = jwt as { verify: ReturnType<typeof vi.fn> };
const mockedService = requestsService as unknown as {
  [K in keyof typeof requestsService]: ReturnType<typeof vi.fn>;
};

// ─── Helper: set up JWT mock for a user ──────────────

function asUser(userId = 'user-id-1', roles = ['USER']) {
  mockedJwt.verify.mockReturnValue({ sub: userId, roles });
}

function makeRequest(overrides: object = {}) {
  return {
    id: 'req-id-1',
    userId: 'user-id-1',
    categoryId: 'cat-id-1',
    title: 'Solicitud de orientación médica',
    description: 'Necesito orientación sobre mi diagnóstico reciente.',
    status: 'SUBMITTED',
    priority: 'MEDIUM',
    assignedAdvisorId: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

const VALID_CREATE_DTO = {
  categoryId: 'cat-id-1',
  title: 'Solicitud de orientación médica',
  description: 'Necesito orientación sobre mi diagnóstico reciente de hipertensión.',
  priority: 'MEDIUM',
};

// ─── POST /api/requests ──────────────────────────────

describe('POST /api/requests', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns 201 and created request for authenticated user', async () => {
    asUser();
    mockedService.create.mockResolvedValue(makeRequest());

    const res = await request(app)
      .post('/api/requests')
      .set('Authorization', 'Bearer valid-token')
      .send(VALID_CREATE_DTO);

    expect(res.status).toBe(201);
    expect(res.body.data.id).toBe('req-id-1');
  });

  it('returns 401 without auth token', async () => {
    const res = await request(app)
      .post('/api/requests')
      .send(VALID_CREATE_DTO);

    expect(res.status).toBe(401);
  });

  it('returns 400 for invalid body (short description)', async () => {
    asUser();

    const res = await request(app)
      .post('/api/requests')
      .set('Authorization', 'Bearer valid-token')
      .send({ ...VALID_CREATE_DTO, description: 'Corta' }); // < 20 chars

    expect(res.status).toBe(400);
    expect(res.body.stack).toBeUndefined();
  });

  it('returns 400 when title is missing', async () => {
    asUser();

    const res = await request(app)
      .post('/api/requests')
      .set('Authorization', 'Bearer valid-token')
      .send({ description: 'Descripción larga de la solicitud médica.', priority: 'LOW' });

    expect(res.status).toBe(400);
  });
});

// ─── GET /api/requests ───────────────────────────────

describe('GET /api/requests', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns 200 with paginated requests', async () => {
    asUser();
    mockedService.list.mockResolvedValue({
      data: [makeRequest()],
      meta: { total: 1, page: 1, limit: 10, totalPages: 1 },
    });

    const res = await request(app)
      .get('/api/requests')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.meta).toBeDefined();
  });

  it('returns 401 without token', async () => {
    const res = await request(app).get('/api/requests');
    expect(res.status).toBe(401);
  });

  it('passes query filters to service', async () => {
    asUser();
    mockedService.list.mockResolvedValue({
      data: [],
      meta: { total: 0, page: 1, limit: 10, totalPages: 0 },
    });

    await request(app)
      .get('/api/requests?status=SUBMITTED&page=2&limit=5')
      .set('Authorization', 'Bearer valid-token');

    expect(mockedService.list).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ status: 'SUBMITTED', page: 2, limit: 5 }),
    );
  });
});

// ─── GET /api/requests/:id ───────────────────────────

describe('GET /api/requests/:id', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns 200 with request detail', async () => {
    asUser();
    mockedService.getById.mockResolvedValue(makeRequest());

    const res = await request(app)
      .get('/api/requests/req-id-1')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe('req-id-1');
  });

  it('returns 404 when request not found', async () => {
    asUser();
    mockedService.getById.mockRejectedValue(
      Object.assign(new Error('Not found'), { statusCode: 404 }),
    );

    const res = await request(app)
      .get('/api/requests/nonexistent')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(404);
    expect(res.body.stack).toBeUndefined();
  });

  it('returns 403 when user does not own request', async () => {
    asUser();
    mockedService.getById.mockRejectedValue(
      Object.assign(new Error('Forbidden'), { statusCode: 403 }),
    );

    const res = await request(app)
      .get('/api/requests/other-user-req')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(403);
  });
});

// ─── PATCH /api/requests/:id/transition ──────────────

describe('PATCH /api/requests/:id/transition', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns 200 on valid DRAFT → SUBMITTED transition', async () => {
    asUser();
    mockedService.transition.mockResolvedValue(
      makeRequest({ status: 'SUBMITTED' }),
    );

    const res = await request(app)
      .patch('/api/requests/req-id-1/transition')
      .set('Authorization', 'Bearer valid-token')
      .send({ action: 'SUBMIT' });

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('SUBMITTED');
  });

  it('returns 422 on invalid transition', async () => {
    asUser();
    mockedService.transition.mockRejectedValue(
      Object.assign(new Error('Invalid transition'), {
        statusCode: 422,
        code: 'INVALID_TRANSITION',
      }),
    );

    const res = await request(app)
      .patch('/api/requests/req-id-1/transition')
      .set('Authorization', 'Bearer valid-token')
      .send({ action: 'CLOSE' }); // invalid from DRAFT

    expect(res.status).toBe(422);
    expect(res.body.stack).toBeUndefined();
  });
});

// ─── POST /api/requests/:id/comments ─────────────────

describe('POST /api/requests/:id/comments', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns 201 for a new comment', async () => {
    asUser();
    mockedService.addComment.mockResolvedValue({
      id: 'comment-id-1',
      requestId: 'req-id-1',
      userId: 'user-id-1',
      content: 'Gracias por la información.',
      isInternalNote: false,
      createdAt: new Date().toISOString(),
    });

    const res = await request(app)
      .post('/api/requests/req-id-1/comments')
      .set('Authorization', 'Bearer valid-token')
      .send({ content: 'Gracias por la información.' });

    expect(res.status).toBe(201);
  });

  it('returns 403 if non-advisor tries to add internal note', async () => {
    asUser('user-id-1', ['USER']);
    mockedService.addComment.mockRejectedValue(
      Object.assign(new Error('Forbidden'), { statusCode: 403, code: 'INSUFFICIENT_ROLE' }),
    );

    const res = await request(app)
      .post('/api/requests/req-id-1/comments')
      .set('Authorization', 'Bearer valid-token')
      .send({ content: 'Nota interna.', isInternalNote: true });

    expect(res.status).toBe(403);
  });
});

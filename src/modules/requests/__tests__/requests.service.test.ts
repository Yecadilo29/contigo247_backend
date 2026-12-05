import { describe, it, expect, vi, beforeEach, type MockedFunction } from 'vitest';
import { requestsService } from '../requests.service.js';
import { requestsRepository } from '../requests.repository.js';
import {
  NotFoundError,
  AuthorizationError,
  BusinessRuleError,
} from '../../../common/errors/AppError.js';
import type { RoleName } from '@prisma/client';

vi.mock('../requests.repository.js');
vi.mock('../../../middlewares/auditLogger.js', () => ({ recordAudit: vi.fn() }));
vi.mock('../../../config/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const mockedRepo = requestsRepository as unknown as {
  [K in keyof typeof requestsRepository]: MockedFunction<typeof requestsRepository[K]>;
};

// ─── Helpers ──────────────────────────────────────────

function makeRequest(overrides: object = {}) {
  return {
    id: 'req-id-1',
    userId: 'user-id-1',
    beneficiaryId: null,
    categoryId: 'cat-id-1',
    title: 'Mi solicitud de prueba',
    description: 'Descripción de la solicitud de prueba',
    status: 'DRAFT',
    priority: 'MEDIUM',
    assignedToId: null,
    assignedTo: null,
    resolvedAt: null,
    closedAt: null,
    cancelledAt: null,
    cancelReason: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    category: { id: 'cat-id-1', name: 'Medicamentos' },
    user: { id: 'user-id-1', firstName: 'María', lastName: 'García' },
    _count: { comments: 0, documents: 0 },
    ...overrides,
  };
}

const USER_ROLES: RoleName[] = ['USER'];
const ADVISOR_ROLES: RoleName[] = ['ADVISOR'];
const ADMIN_ROLES: RoleName[] = ['ADMIN'];

// ─── create ───────────────────────────────────────────

describe('requestsService.create', () => {
  beforeEach(() => vi.clearAllMocks());

  it('creates a request in DRAFT status', async () => {
    mockedRepo.create.mockResolvedValue(makeRequest() as any);
    const result = await requestsService.create('user-id-1', {
      title: 'Mi solicitud',
      description: 'Descripción válida de la solicitud',
      categoryId: 'cat-id-1',
      priority: 'MEDIUM',
    });
    expect(result.status).toBe('DRAFT');
    expect(result.userId).toBe('user-id-1');
  });
});

// ─── getById ──────────────────────────────────────────

describe('requestsService.getById', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns request for the owner', async () => {
    mockedRepo.findById.mockResolvedValue(makeRequest() as any);
    const result = await requestsService.getById('req-id-1', 'user-id-1', USER_ROLES);
    expect(result.id).toBe('req-id-1');
  });

  it('throws NotFoundError when user tries to access another user request', async () => {
    mockedRepo.findById.mockResolvedValue(null); // scoped to userId → null
    await expect(
      requestsService.getById('req-id-1', 'other-user', USER_ROLES),
    ).rejects.toThrow(NotFoundError);
  });

  it('allows advisor to access any request', async () => {
    mockedRepo.findById.mockResolvedValue(makeRequest() as any);
    const result = await requestsService.getById('req-id-1', 'advisor-id', ADVISOR_ROLES);
    expect(result.id).toBe('req-id-1');
  });
});

// ─── submit ───────────────────────────────────────────

describe('requestsService.submit', () => {
  beforeEach(() => vi.clearAllMocks());

  it('transitions DRAFT → SUBMITTED for owner', async () => {
    mockedRepo.findById.mockResolvedValue(makeRequest({ status: 'DRAFT' }) as any);
    mockedRepo.update.mockResolvedValue(makeRequest({ status: 'SUBMITTED' }) as any);
    mockedRepo.addTimelineEntry.mockResolvedValue({} as any);

    const result = await requestsService.submit('req-id-1', 'user-id-1');
    expect(result.status).toBe('SUBMITTED');
  });

  it('throws BusinessRuleError when request is not DRAFT', async () => {
    mockedRepo.findById.mockResolvedValue(makeRequest({ status: 'SUBMITTED' }) as any);
    await expect(requestsService.submit('req-id-1', 'user-id-1')).rejects.toThrow(
      BusinessRuleError,
    );
  });

  it('throws NotFoundError when request not found', async () => {
    mockedRepo.findById.mockResolvedValue(null);
    await expect(requestsService.submit('req-id-1', 'user-id-1')).rejects.toThrow(NotFoundError);
  });
});

// ─── transition (state machine) ───────────────────────

describe('requestsService.transition — state machine', () => {
  beforeEach(() => vi.clearAllMocks());

  it('SUBMITTED → IN_REVIEW by advisor', async () => {
    mockedRepo.findById.mockResolvedValue(makeRequest({ status: 'SUBMITTED' }) as any);
    mockedRepo.update.mockResolvedValue(makeRequest({ status: 'IN_REVIEW' }) as any);
    mockedRepo.addTimelineEntry.mockResolvedValue({} as any);

    const result = await requestsService.transition('req-id-1', 'advisor-id', ADVISOR_ROLES, 'IN_REVIEW');
    expect(result.status).toBe('IN_REVIEW');
  });

  it('IN_REVIEW → IN_PROGRESS by advisor', async () => {
    mockedRepo.findById.mockResolvedValue(makeRequest({ status: 'IN_REVIEW' }) as any);
    mockedRepo.update.mockResolvedValue(makeRequest({ status: 'IN_PROGRESS' }) as any);
    mockedRepo.addTimelineEntry.mockResolvedValue({} as any);

    const result = await requestsService.transition('req-id-1', 'advisor-id', ADVISOR_ROLES, 'IN_PROGRESS');
    expect(result.status).toBe('IN_PROGRESS');
  });

  it('IN_PROGRESS → RESOLVED by advisor', async () => {
    mockedRepo.findById.mockResolvedValue(makeRequest({ status: 'IN_PROGRESS' }) as any);
    mockedRepo.update.mockResolvedValue(makeRequest({ status: 'RESOLVED', resolvedAt: new Date() }) as any);
    mockedRepo.addTimelineEntry.mockResolvedValue({} as any);

    const result = await requestsService.transition('req-id-1', 'advisor-id', ADVISOR_ROLES, 'RESOLVED');
    expect(result.status).toBe('RESOLVED');
  });

  it('RESOLVED → CLOSED by owner', async () => {
    mockedRepo.findById.mockResolvedValue(makeRequest({ userId: 'user-id-1', status: 'RESOLVED' }) as any);
    mockedRepo.update.mockResolvedValue(makeRequest({ status: 'CLOSED', closedAt: new Date() }) as any);
    mockedRepo.addTimelineEntry.mockResolvedValue({} as any);

    const result = await requestsService.transition('req-id-1', 'user-id-1', USER_ROLES, 'CLOSED');
    expect(result.status).toBe('CLOSED');
  });

  it('throws BusinessRuleError for invalid transition (DRAFT → CLOSED)', async () => {
    mockedRepo.findById.mockResolvedValue(makeRequest({ status: 'DRAFT' }) as any);
    await expect(
      requestsService.transition('req-id-1', 'advisor-id', ADVISOR_ROLES, 'CLOSED'),
    ).rejects.toThrow(BusinessRuleError);
  });

  it('throws AuthorizationError when USER tries to do advisor-only transition', async () => {
    mockedRepo.findById.mockResolvedValue(makeRequest({ status: 'SUBMITTED' }) as any);
    await expect(
      requestsService.transition('req-id-1', 'user-id-1', USER_ROLES, 'IN_REVIEW'),
    ).rejects.toThrow(AuthorizationError);
  });

  it('throws BusinessRuleError when transitioning from terminal state', async () => {
    mockedRepo.findById.mockResolvedValue(makeRequest({ status: 'CLOSED' }) as any);
    await expect(
      requestsService.transition('req-id-1', 'advisor-id', ADVISOR_ROLES, 'IN_REVIEW'),
    ).rejects.toThrow(BusinessRuleError);
  });

  it('WAITING_USER → IN_PROGRESS by owner', async () => {
    mockedRepo.findById.mockResolvedValue(makeRequest({ userId: 'user-id-1', status: 'WAITING_USER' }) as any);
    mockedRepo.update.mockResolvedValue(makeRequest({ status: 'IN_PROGRESS' }) as any);
    mockedRepo.addTimelineEntry.mockResolvedValue({} as any);

    const result = await requestsService.transition('req-id-1', 'user-id-1', USER_ROLES, 'IN_PROGRESS');
    expect(result.status).toBe('IN_PROGRESS');
  });
});

// ─── cancel ───────────────────────────────────────────

describe('requestsService.cancel', () => {
  beforeEach(() => vi.clearAllMocks());

  it('owner can cancel their own DRAFT request', async () => {
    mockedRepo.findById.mockResolvedValue(makeRequest({ userId: 'user-id-1', status: 'DRAFT' }) as any);
    mockedRepo.update.mockResolvedValue(makeRequest({ status: 'CANCELLED' }) as any);
    mockedRepo.addTimelineEntry.mockResolvedValue({} as any);

    const result = await requestsService.cancel('req-id-1', 'user-id-1', USER_ROLES, 'No necesito');
    expect(result.status).toBe('CANCELLED');
  });

  it('throws AuthorizationError when another user tries to cancel', async () => {
    mockedRepo.findById.mockResolvedValue(makeRequest({ userId: 'user-id-1', status: 'DRAFT' }) as any);
    await expect(
      requestsService.cancel('req-id-1', 'other-user', USER_ROLES),
    ).rejects.toThrow(AuthorizationError);
  });

  it('throws BusinessRuleError when already cancelled', async () => {
    mockedRepo.findById.mockResolvedValue(makeRequest({ status: 'CANCELLED' }) as any);
    await expect(
      requestsService.cancel('req-id-1', 'user-id-1', USER_ROLES),
    ).rejects.toThrow(BusinessRuleError);
  });
});

// ─── addComment ───────────────────────────────────────

describe('requestsService.addComment', () => {
  beforeEach(() => vi.clearAllMocks());

  it('owner can add a public comment', async () => {
    mockedRepo.findById.mockResolvedValue(makeRequest({ userId: 'user-id-1' }) as any);
    mockedRepo.addComment.mockResolvedValue({
      id: 'comment-id',
      requestId: 'req-id-1',
      authorId: 'user-id-1',
      content: 'Hola',
      isInternal: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      author: { id: 'user-id-1', firstName: 'María', lastName: 'García' },
    } as any);

    const result = await requestsService.addComment(
      'req-id-1',
      'user-id-1',
      USER_ROLES,
      { content: 'Hola', isInternal: false },
    );
    expect(result.content).toBe('Hola');
  });

  it('throws AuthorizationError when USER tries to post internal comment', async () => {
    mockedRepo.findById.mockResolvedValue(makeRequest({ userId: 'user-id-1' }) as any);
    await expect(
      requestsService.addComment('req-id-1', 'user-id-1', USER_ROLES, {
        content: 'Nota interna',
        isInternal: true,
      }),
    ).rejects.toThrow(AuthorizationError);
  });

  it('advisor can post internal comment', async () => {
    mockedRepo.findById.mockResolvedValue(makeRequest() as any);
    mockedRepo.addComment.mockResolvedValue({
      id: 'comment-id',
      requestId: 'req-id-1',
      authorId: 'advisor-id',
      content: 'Nota interna',
      isInternal: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      author: { id: 'advisor-id', firstName: 'Carlos', lastName: 'López' },
    } as any);

    const result = await requestsService.addComment(
      'req-id-1',
      'advisor-id',
      ADVISOR_ROLES,
      { content: 'Nota interna', isInternal: true },
    );
    expect(result.isInternal).toBe(true);
  });

  it('throws AuthorizationError when user comments on another user request', async () => {
    mockedRepo.findById.mockResolvedValue(makeRequest({ userId: 'another-user' }) as any);
    await expect(
      requestsService.addComment('req-id-1', 'user-id-1', USER_ROLES, {
        content: 'Hola',
        isInternal: false,
      }),
    ).rejects.toThrow(AuthorizationError);
  });
});

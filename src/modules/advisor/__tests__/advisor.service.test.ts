import { describe, it, expect, vi, beforeEach, type MockedFunction } from 'vitest';
import { advisorService } from '../advisor.service.js';
import { advisorRepository } from '../advisor.repository.js';
import { notificationsService } from '../../notifications/notifications.service.js';
import { NotFoundError, BusinessRuleError } from '../../../common/errors/AppError.js';

vi.mock('../advisor.repository.js');
vi.mock('../../notifications/notifications.service.js', () => ({
  notificationsService: { send: vi.fn() },
}));
vi.mock('../../../middlewares/auditLogger.js', () => ({
  recordAudit: vi.fn(),
}));
vi.mock('../../../config/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const mockedRepo = advisorRepository as unknown as {
  [K in keyof typeof advisorRepository]: MockedFunction<typeof advisorRepository[K]>;
};

// ─── Helpers ──────────────────────────────────────────

function makeCase(overrides: object = {}) {
  return {
    id: 'case-id-1',
    userId: 'user-id-1',
    advisorId: 'advisor-id-1',
    requestId: null,
    type: 'GENERAL',
    status: 'OPEN',
    priority: 'MEDIUM',
    subject: 'Orientación médica',
    description: 'Necesito orientación sobre mi diagnóstico',
    resolution: null,
    resolvedAt: null,
    closedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

// ─── createCase ───────────────────────────────────────

describe('advisorService.createCase', () => {
  beforeEach(() => vi.clearAllMocks());

  it('creates case and fires notification', async () => {
    mockedRepo.createCase.mockResolvedValue(makeCase() as any);

    const result = await advisorService.createCase('advisor-id-1', {
      userId: 'user-id-1',
      type: 'GENERAL',
      subject: 'Orientación médica',
      description: 'Necesito orientación',
    });

    expect(result.id).toBe('case-id-1');
    expect(mockedRepo.createCase).toHaveBeenCalledOnce();
    // Notification is fire-and-forget — just check it was invoked
    expect(notificationsService.send).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-id-1', type: 'CASE_ASSIGNED' }),
    );
  });

  it('assigns default MEDIUM priority when not specified', async () => {
    mockedRepo.createCase.mockResolvedValue(makeCase() as any);

    await advisorService.createCase('advisor-id-1', {
      userId: 'user-id-1',
      type: 'GENERAL',
      subject: 'Test',
      description: 'Test description',
      // priority omitted
    });

    expect(mockedRepo.createCase).toHaveBeenCalledWith(
      expect.objectContaining({ priority: 'MEDIUM' }),
    );
  });
});

// ─── getCaseById ──────────────────────────────────────

describe('advisorService.getCaseById', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns case when found', async () => {
    mockedRepo.findCaseById.mockResolvedValue(makeCase() as any);

    const result = await advisorService.getCaseById('case-id-1');

    expect(result.id).toBe('case-id-1');
  });

  it('throws NotFoundError when case does not exist', async () => {
    mockedRepo.findCaseById.mockResolvedValue(null);

    await expect(
      advisorService.getCaseById('nonexistent'),
    ).rejects.toThrow(NotFoundError);
  });
});

// ─── listCases ────────────────────────────────────────

describe('advisorService.listCases', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns paginated cases for advisor', async () => {
    mockedRepo.findManyCases.mockResolvedValue({
      data: [makeCase() as any],
      total: 1,
    });

    const result = await advisorService.listCases('advisor-id-1', {
      page: 1,
      limit: 20,
    });

    expect(result.data).toHaveLength(1);
    expect(result.meta.total).toBe(1);
  });

  it('filters by assignedToMe when flag is set', async () => {
    mockedRepo.findManyCases.mockResolvedValue({ data: [], total: 0 });

    await advisorService.listCases('advisor-id-1', {
      page: 1,
      limit: 20,
      assignedToMe: true,
    });

    expect(mockedRepo.findManyCases).toHaveBeenCalledWith(
      expect.objectContaining({
        assignedToMe: true,
        currentAdvisorId: 'advisor-id-1',
      }),
    );
  });
});

// ─── closeCase ────────────────────────────────────────

describe('advisorService.closeCase', () => {
  beforeEach(() => vi.clearAllMocks());

  it('closes an open case and sends notification', async () => {
    mockedRepo.findCaseById.mockResolvedValue(makeCase() as any);
    mockedRepo.updateCase.mockResolvedValue(
      makeCase({ status: 'CLOSED', closedAt: new Date() }) as any,
    );

    const result = await advisorService.closeCase('case-id-1', 'advisor-id-1', {
      resolution: 'Caso resuelto satisfactoriamente.',
    });

    expect(result.status).toBe('CLOSED');
    expect(mockedRepo.updateCase).toHaveBeenCalledWith(
      'case-id-1',
      expect.objectContaining({ status: 'CLOSED', resolution: 'Caso resuelto satisfactoriamente.' }),
    );
    expect(notificationsService.send).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'CASE_UPDATED' }),
    );
  });

  it('throws BusinessRuleError if case is already closed', async () => {
    mockedRepo.findCaseById.mockResolvedValue(
      makeCase({ status: 'CLOSED', closedAt: new Date() }) as any,
    );

    await expect(
      advisorService.closeCase('case-id-1', 'advisor-id-1', { resolution: 'X' }),
    ).rejects.toThrow(BusinessRuleError);

    expect(mockedRepo.updateCase).not.toHaveBeenCalled();
  });

  it('throws NotFoundError when case does not exist', async () => {
    mockedRepo.findCaseById.mockResolvedValue(null);

    await expect(
      advisorService.closeCase('nonexistent', 'advisor-id-1', { resolution: 'X' }),
    ).rejects.toThrow(NotFoundError);
  });
});

// ─── updateCase ───────────────────────────────────────

describe('advisorService.updateCase', () => {
  beforeEach(() => vi.clearAllMocks());

  it('updates an open case', async () => {
    mockedRepo.findCaseById.mockResolvedValue(makeCase() as any);
    mockedRepo.updateCase.mockResolvedValue(
      makeCase({ priority: 'HIGH' }) as any,
    );

    const result = await advisorService.updateCase('case-id-1', 'advisor-id-1', {
      priority: 'HIGH',
    });

    expect(result.priority).toBe('HIGH');
  });

  it('throws BusinessRuleError when trying to update a closed case', async () => {
    mockedRepo.findCaseById.mockResolvedValue(
      makeCase({ status: 'CLOSED' }) as any,
    );

    await expect(
      advisorService.updateCase('case-id-1', 'advisor-id-1', { priority: 'HIGH' }),
    ).rejects.toThrow(BusinessRuleError);
  });
});

// ─── listRequests ─────────────────────────────────────

describe('advisorService.listRequests', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns paginated requests for advisor', async () => {
    mockedRepo.findRequestsForAdvisor.mockResolvedValue({
      data: [{ id: 'req-1', status: 'SUBMITTED' } as any],
      total: 1,
    });

    const result = await advisorService.listRequests('advisor-id-1', {
      page: 1,
      limit: 20,
    });

    expect(result.data).toHaveLength(1);
    expect(result.meta.total).toBe(1);
  });

  it('filters by assignedToMe when flag is set', async () => {
    mockedRepo.findRequestsForAdvisor.mockResolvedValue({ data: [], total: 0 });

    await advisorService.listRequests('advisor-id-1', {
      page: 1,
      limit: 20,
      assignedToMe: true,
    });

    expect(mockedRepo.findRequestsForAdvisor).toHaveBeenCalledWith(
      expect.objectContaining({ assignedToAdvisorId: 'advisor-id-1' }),
    );
  });
});

// ─── selfAssign ───────────────────────────────────────

describe('advisorService.selfAssign', () => {
  beforeEach(() => vi.clearAllMocks());

  it('assigns request to self', async () => {
    mockedRepo.assignRequest.mockResolvedValue(undefined);

    await advisorService.selfAssign('req-id-1', 'advisor-id-1');

    expect(mockedRepo.assignRequest).toHaveBeenCalledWith('req-id-1', 'advisor-id-1');
  });

  it('propagates repository errors', async () => {
    mockedRepo.assignRequest.mockRejectedValue(new Error('Request already assigned'));

    await expect(
      advisorService.selfAssign('req-id-1', 'advisor-id-1'),
    ).rejects.toThrow('Request already assigned');
  });
});

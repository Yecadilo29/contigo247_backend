import { describe, it, expect, vi, beforeEach, type MockedFunction } from 'vitest';
import { adminService } from '../admin.service.js';
import { adminRepository } from '../admin.repository.js';
import { BusinessRuleError, ConflictError } from '../../../common/errors/AppError.js';

vi.mock('../admin.repository.js');
vi.mock('../../../middlewares/auditLogger.js', () => ({
  recordAudit: vi.fn(),
}));
vi.mock('../../../config/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const mockedRepo = adminRepository as unknown as {
  [K in keyof typeof adminRepository]: MockedFunction<typeof adminRepository[K]>;
};

// ─── Helpers ──────────────────────────────────────────

function makeCategory(overrides: object = {}) {
  return {
    id: 'cat-id-1',
    name: 'Oncología',
    description: 'Casos oncológicos',
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeAuditEntry(overrides: object = {}) {
  return {
    id: 'log-id-1',
    userId: 'user-id-1',
    action: 'LOGIN',
    entity: 'auth',
    entityId: null,
    detail: {},
    ipAddress: '127.0.0.1',
    userAgent: 'vitest',
    createdAt: new Date(),
    ...overrides,
  };
}

function makeDashboardStats() {
  return {
    users: { total: 120, active: 110, newThisMonth: 5 },
    requests: { total: 89, open: 23, resolvedThisMonth: 12 },
    appointments: { total: 45, scheduled: 10, completedThisMonth: 8 },
    documents: { total: 200, uploadedThisMonth: 15 },
    cases: { total: 60, open: 23, closedThisMonth: 7 },
  };
}

// ─── getDashboardStats ────────────────────────────────

describe('adminService.getDashboardStats', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns structured stats object', async () => {
    mockedRepo.getDashboardStats.mockResolvedValue(makeDashboardStats() as any);

    const result = await adminService.getDashboardStats('admin-id', {});

    expect(result).toMatchObject({
      users: { total: 120 },
      requests: { open: 23 },
      cases: { open: 23 },
    });
  });

  it('forwards date range to repository', async () => {
    mockedRepo.getDashboardStats.mockResolvedValue(makeDashboardStats() as any);

    const from = '2024-01-01';
    const to = '2024-12-31';
    await adminService.getDashboardStats('admin-id', { from, to });

    expect(mockedRepo.getDashboardStats).toHaveBeenCalledWith(
      new Date(from),
      new Date(to),
    );
  });

  it('calls getDashboardStats with no dates when range not provided', async () => {
    mockedRepo.getDashboardStats.mockResolvedValue(makeDashboardStats() as any);

    await adminService.getDashboardStats('admin-id', {});

    expect(mockedRepo.getDashboardStats).toHaveBeenCalledWith(undefined, undefined);
  });
});

// ─── getAuditLogs ─────────────────────────────────────

describe('adminService.getAuditLogs', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns paginated audit logs', async () => {
    mockedRepo.findAuditLogs.mockResolvedValue({
      data: [makeAuditEntry() as any],
      total: 1,
    });

    const result = await adminService.getAuditLogs('admin-id', { page: 1, limit: 20 });

    expect(result.data).toHaveLength(1);
    expect(result.meta.total).toBe(1);
  });

  it('forwards all filters to repository', async () => {
    mockedRepo.findAuditLogs.mockResolvedValue({ data: [], total: 0 });

    await adminService.getAuditLogs('admin-id', {
      page: 1,
      limit: 10,
      userId: 'user-id-1',
      action: 'LOGIN',
      entity: 'auth',
    });

    expect(mockedRepo.findAuditLogs).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-id-1',
        action: 'LOGIN',
        entity: 'auth',
      }),
    );
  });
});

// ─── listCategories ───────────────────────────────────

describe('adminService.listCategories', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns all categories from repository', async () => {
    mockedRepo.findAllCategories.mockResolvedValue([
      makeCategory() as any,
      makeCategory({ id: 'cat-id-2', name: 'Cardiología' }) as any,
    ]);

    const result = await adminService.listCategories();

    expect(result).toHaveLength(2);
  });
});

// ─── createCategory ───────────────────────────────────

describe('adminService.createCategory', () => {
  beforeEach(() => vi.clearAllMocks());

  it('creates category and returns it', async () => {
    mockedRepo.createCategory.mockResolvedValue(makeCategory() as any);

    const result = await adminService.createCategory('admin-id', {
      name: 'Oncología',
      description: 'Desc',
    });

    expect(result.name).toBe('Oncología');
    expect(mockedRepo.createCategory).toHaveBeenCalledOnce();
  });

  it('propagates ConflictError on duplicate name', async () => {
    mockedRepo.createCategory.mockRejectedValue(
      new ConflictError('Category name already exists'),
    );

    await expect(
      adminService.createCategory('admin-id', { name: 'Oncología', description: '' }),
    ).rejects.toThrow(ConflictError);
  });
});

// ─── updateCategory ───────────────────────────────────

describe('adminService.updateCategory', () => {
  beforeEach(() => vi.clearAllMocks());

  it('updates category and returns updated version', async () => {
    mockedRepo.updateCategory.mockResolvedValue(
      makeCategory({ name: 'Actualizado' }) as any,
    );

    const result = await adminService.updateCategory('admin-id', 'cat-id-1', {
      name: 'Actualizado',
    });

    expect(result.name).toBe('Actualizado');
    expect(mockedRepo.updateCategory).toHaveBeenCalledWith(
      'cat-id-1',
      expect.objectContaining({ name: 'Actualizado' }),
    );
  });
});

// ─── deleteCategory ───────────────────────────────────

describe('adminService.deleteCategory', () => {
  beforeEach(() => vi.clearAllMocks());

  it('deletes category successfully', async () => {
    mockedRepo.deleteCategory.mockResolvedValue(undefined);

    await adminService.deleteCategory('admin-id', 'cat-id-1');

    expect(mockedRepo.deleteCategory).toHaveBeenCalledWith('cat-id-1');
  });

  it('throws BusinessRuleError when category has active requests', async () => {
    mockedRepo.deleteCategory.mockRejectedValue(
      new Error('CATEGORY_IN_USE:5'),
    );

    await expect(
      adminService.deleteCategory('admin-id', 'cat-id-1'),
    ).rejects.toThrow(BusinessRuleError);

    await expect(
      adminService.deleteCategory('admin-id', 'cat-id-1'),
    ).rejects.toThrow(/5 solicitud/);
  });

  it('re-throws non-CATEGORY_IN_USE errors as-is', async () => {
    const dbError = new Error('DB connection error');
    mockedRepo.deleteCategory.mockRejectedValue(dbError);

    await expect(
      adminService.deleteCategory('admin-id', 'cat-id-1'),
    ).rejects.toThrow('DB connection error');
  });
});

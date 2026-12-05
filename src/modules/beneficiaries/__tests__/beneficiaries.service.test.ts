import { describe, it, expect, vi, beforeEach, type MockedFunction } from 'vitest';
import { beneficiariesService } from '../beneficiaries.service.js';
import { beneficiariesRepository } from '../beneficiaries.repository.js';
import {
  NotFoundError,
  AuthorizationError,
  ConflictError,
} from '../../../common/errors/AppError.js';

vi.mock('../beneficiaries.repository.js');
vi.mock('../../../config/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const mockedRepo = beneficiariesRepository as unknown as {
  [K in keyof typeof beneficiariesRepository]: MockedFunction<typeof beneficiariesRepository[K]>;
};

// ─── Helpers ──────────────────────────────────────────

function makeBeneficiary(overrides: object = {}) {
  return {
    id: 'ben-id-1',
    userId: 'user-id-1',
    firstName: 'Pedro',
    lastName: 'García',
    relationship: 'SPOUSE',
    dateOfBirth: new Date('1990-05-15'),
    documentType: 'CC',
    documentNumber: '1234567890',
    eps: 'EPS Sura',
    prepagada: null,
    phone: null,
    notes: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    ...overrides,
  };
}

// ─── create ───────────────────────────────────────────

describe('beneficiariesService.create', () => {
  const dto = {
    firstName: 'Pedro',
    lastName: 'García',
    relationship: 'SPOUSE' as const,
    dateOfBirth: '1990-05-15',
    documentType: 'CC' as const,
    documentNumber: '1234567890',
  };

  beforeEach(() => vi.clearAllMocks());

  it('creates beneficiary for the authenticated user', async () => {
    mockedRepo.countByUser.mockResolvedValue(0);
    mockedRepo.findByDocument.mockResolvedValue(null);
    mockedRepo.create.mockResolvedValue(makeBeneficiary() as any);

    const result = await beneficiariesService.create('user-id-1', dto);

    expect(result.userId).toBe('user-id-1');
    expect(mockedRepo.create).toHaveBeenCalledOnce();
  });

  it('throws ConflictError if document already registered', async () => {
    mockedRepo.countByUser.mockResolvedValue(0);
    mockedRepo.findByDocument.mockResolvedValue(makeBeneficiary() as any);

    await expect(beneficiariesService.create('user-id-1', dto)).rejects.toThrow(ConflictError);
  });

  it('throws BusinessRuleError if user exceeds beneficiary limit', async () => {
    mockedRepo.countByUser.mockResolvedValue(10); // at limit

    await expect(beneficiariesService.create('user-id-1', dto)).rejects.toThrow(
      expect.objectContaining({ code: 'BENEFICIARY_LIMIT_REACHED' }),
    );
  });
});

// ─── getById ──────────────────────────────────────────

describe('beneficiariesService.getById', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns beneficiary for the owner', async () => {
    mockedRepo.findById.mockResolvedValue(makeBeneficiary() as any);

    const result = await beneficiariesService.getById('ben-id-1', 'user-id-1', ['USER']);

    expect(result.id).toBe('ben-id-1');
  });

  it('throws NotFoundError if beneficiary does not exist', async () => {
    mockedRepo.findById.mockResolvedValue(null);

    await expect(
      beneficiariesService.getById('nonexistent', 'user-id-1', ['USER']),
    ).rejects.toThrow(NotFoundError);
  });

  it('throws AuthorizationError if user is not the owner', async () => {
    mockedRepo.findById.mockResolvedValue(makeBeneficiary({ userId: 'other-user' }) as any);

    await expect(
      beneficiariesService.getById('ben-id-1', 'user-id-1', ['USER']),
    ).rejects.toThrow(AuthorizationError);
  });

  it('allows admin to access any beneficiary', async () => {
    mockedRepo.findById.mockResolvedValue(makeBeneficiary({ userId: 'other-user' }) as any);

    const result = await beneficiariesService.getById('ben-id-1', 'admin-id', ['ADMIN']);

    expect(result.id).toBe('ben-id-1');
  });
});

// ─── update ───────────────────────────────────────────

describe('beneficiariesService.update', () => {
  beforeEach(() => vi.clearAllMocks());

  it('updates beneficiary owned by actor', async () => {
    const ben = makeBeneficiary();
    mockedRepo.findById.mockResolvedValue(ben as any);
    mockedRepo.update.mockResolvedValue({ ...ben, firstName: 'Updated' } as any);

    const result = await beneficiariesService.update('ben-id-1', 'user-id-1', ['USER'], {
      firstName: 'Updated',
    });

    expect(result.firstName).toBe('Updated');
  });

  it('throws AuthorizationError if not owner', async () => {
    mockedRepo.findById.mockResolvedValue(makeBeneficiary({ userId: 'other-user' }) as any);

    await expect(
      beneficiariesService.update('ben-id-1', 'user-id-1', ['USER'], { firstName: 'X' }),
    ).rejects.toThrow(AuthorizationError);
  });
});

// ─── delete (soft) ────────────────────────────────────

describe('beneficiariesService.delete', () => {
  beforeEach(() => vi.clearAllMocks());

  it('soft-deletes beneficiary for owner', async () => {
    mockedRepo.findById.mockResolvedValue(makeBeneficiary() as any);
    mockedRepo.softDelete.mockResolvedValue(undefined);

    await beneficiariesService.delete('ben-id-1', 'user-id-1', ['USER']);

    expect(mockedRepo.softDelete).toHaveBeenCalledWith('ben-id-1');
  });

  it('throws AuthorizationError if not owner or admin', async () => {
    mockedRepo.findById.mockResolvedValue(makeBeneficiary({ userId: 'other-user' }) as any);

    await expect(
      beneficiariesService.delete('ben-id-1', 'user-id-1', ['USER']),
    ).rejects.toThrow(AuthorizationError);
  });
});

// ─── list ─────────────────────────────────────────────

describe('beneficiariesService.list', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns paginated beneficiaries for the user', async () => {
    mockedRepo.findMany.mockResolvedValue([makeBeneficiary() as any]);
    mockedRepo.count.mockResolvedValue(1);

    const result = await beneficiariesService.list('user-id-1', ['USER'], { page: 1, limit: 10 });

    expect(result.data).toHaveLength(1);
    expect(result.meta.total).toBe(1);
    expect(result.meta.totalPages).toBe(1);
  });

  it('admin can list all beneficiaries', async () => {
    mockedRepo.findMany.mockResolvedValue([makeBeneficiary() as any]);
    mockedRepo.count.mockResolvedValue(1);

    const result = await beneficiariesService.list('admin-id', ['ADMIN'], { page: 1, limit: 10 });

    expect(result.data).toHaveLength(1);
  });
});

import { describe, it, expect, vi, beforeEach, type MockedFunction } from 'vitest';
import { usersService } from '../users.service.js';
import { usersRepository } from '../users.repository.js';
import {
  NotFoundError,
  ConflictError,
  AuthorizationError,
  BusinessRuleError,
} from '../../../common/errors/AppError.js';

vi.mock('../users.repository.js');
vi.mock('../../../middlewares/auditLogger.js', () => ({ recordAudit: vi.fn() }));
vi.mock('../../../config/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const mockedRepo = usersRepository as unknown as {
  [K in keyof typeof usersRepository]: MockedFunction<typeof usersRepository[K]>;
};

// ─── Helpers ──────────────────────────────────────────

function makeUser(overrides: object = {}) {
  return {
    id: 'user-id-1',
    email: 'user@example.com',
    firstName: 'María',
    lastName: 'García',
    phone: null,
    status: 'ACTIVE' as const,
    emailVerifiedAt: null,
    lastLoginAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    roles: [{ role: { name: 'USER' } }],
    ...overrides,
  };
}

// ─── getProfile ───────────────────────────────────────

describe('usersService.getProfile', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns user response for existing user', async () => {
    mockedRepo.findById.mockResolvedValue(makeUser());
    const result = await usersService.getProfile('user-id-1');
    expect(result.id).toBe('user-id-1');
    expect(result.roles).toEqual(['USER']);
  });

  it('throws NotFoundError for missing user', async () => {
    mockedRepo.findById.mockResolvedValue(null);
    await expect(usersService.getProfile('bad-id')).rejects.toThrow(NotFoundError);
  });
});

// ─── updateProfile ────────────────────────────────────

describe('usersService.updateProfile', () => {
  beforeEach(() => vi.clearAllMocks());

  it('updates and returns the user', async () => {
    const updated = makeUser({ firstName: 'Ana' });
    mockedRepo.findById.mockResolvedValue(makeUser());
    mockedRepo.updateProfile.mockResolvedValue(updated);

    const result = await usersService.updateProfile('user-id-1', { firstName: 'Ana' });
    expect(result.firstName).toBe('Ana');
  });

  it('throws NotFoundError if user does not exist', async () => {
    mockedRepo.findById.mockResolvedValue(null);
    await expect(
      usersService.updateProfile('bad-id', { firstName: 'Ana' }),
    ).rejects.toThrow(NotFoundError);
  });
});

// ─── updateUserStatus ─────────────────────────────────

describe('usersService.updateUserStatus', () => {
  beforeEach(() => vi.clearAllMocks());

  it('updates status for a regular user', async () => {
    const updated = makeUser({ status: 'SUSPENDED' });
    mockedRepo.findById.mockResolvedValue(makeUser());
    mockedRepo.updateStatus.mockResolvedValue(updated);

    const result = await usersService.updateUserStatus(
      'user-id-1',
      { status: 'SUSPENDED' },
      'admin-id',
    );
    expect(result.status).toBe('SUSPENDED');
  });

  it('throws BusinessRuleError when actor changes own status', async () => {
    await expect(
      usersService.updateUserStatus('actor-id', { status: 'INACTIVE' }, 'actor-id'),
    ).rejects.toThrow(BusinessRuleError);
  });

  it('throws AuthorizationError for SUPER_ADMIN target', async () => {
    mockedRepo.findById.mockResolvedValue(
      makeUser({ roles: [{ role: { name: 'SUPER_ADMIN' } }] }),
    );
    await expect(
      usersService.updateUserStatus('super-id', { status: 'SUSPENDED' }, 'admin-id'),
    ).rejects.toThrow(AuthorizationError);
  });

  it('throws NotFoundError for missing user', async () => {
    mockedRepo.findById.mockResolvedValue(null);
    await expect(
      usersService.updateUserStatus('bad-id', { status: 'INACTIVE' }, 'admin-id'),
    ).rejects.toThrow(NotFoundError);
  });
});

// ─── assignRole ───────────────────────────────────────

describe('usersService.assignRole', () => {
  beforeEach(() => vi.clearAllMocks());

  it('assigns a role to a user', async () => {
    mockedRepo.findById
      .mockResolvedValueOnce(makeUser())       // initial find
      .mockResolvedValueOnce(makeUser({ roles: [{ role: { name: 'USER' } }, { role: { name: 'ADVISOR' } }] })); // after assign
    mockedRepo.hasRole.mockResolvedValue(false);
    mockedRepo.findRoleByName.mockResolvedValue({ id: 'role-id', name: 'ADVISOR' });
    mockedRepo.assignRole.mockResolvedValue(undefined);

    const result = await usersService.assignRole(
      'user-id-1',
      { role: 'ADVISOR' },
      'admin-id',
      ['ADMIN'],
    );
    expect(result.roles).toContain('ADVISOR');
  });

  it('throws ConflictError when user already has the role', async () => {
    mockedRepo.findById.mockResolvedValue(makeUser());
    mockedRepo.hasRole.mockResolvedValue(true);

    await expect(
      usersService.assignRole('user-id-1', { role: 'USER' }, 'admin-id', ['ADMIN']),
    ).rejects.toThrow(ConflictError);
  });

  it('throws AuthorizationError when non-super-admin assigns SUPER_ADMIN role', async () => {
    mockedRepo.findById.mockResolvedValue(makeUser());

    await expect(
      usersService.assignRole('user-id-1', { role: 'SUPER_ADMIN' }, 'admin-id', ['ADMIN']),
    ).rejects.toThrow(AuthorizationError);
  });

  it('allows SUPER_ADMIN to assign SUPER_ADMIN role', async () => {
    mockedRepo.findById
      .mockResolvedValueOnce(makeUser())
      .mockResolvedValueOnce(makeUser({ roles: [{ role: { name: 'SUPER_ADMIN' } }] }));
    mockedRepo.hasRole.mockResolvedValue(false);
    mockedRepo.findRoleByName.mockResolvedValue({ id: 'role-id', name: 'SUPER_ADMIN' });
    mockedRepo.assignRole.mockResolvedValue(undefined);

    const result = await usersService.assignRole(
      'user-id-1',
      { role: 'SUPER_ADMIN' },
      'super-id',
      ['SUPER_ADMIN'],
    );
    expect(result.roles).toContain('SUPER_ADMIN');
  });
});

// ─── removeRole ───────────────────────────────────────

describe('usersService.removeRole', () => {
  beforeEach(() => vi.clearAllMocks());

  it('removes a role when user has multiple roles', async () => {
    mockedRepo.findById
      .mockResolvedValueOnce(
        makeUser({ roles: [{ role: { name: 'USER' } }, { role: { name: 'ADVISOR' } }] }),
      )
      .mockResolvedValueOnce(makeUser({ roles: [{ role: { name: 'USER' } }] }));
    mockedRepo.findRoleByName.mockResolvedValue({ id: 'role-id', name: 'ADVISOR' });
    mockedRepo.removeRole.mockResolvedValue(undefined);

    const result = await usersService.removeRole(
      'user-id-1',
      'ADVISOR',
      'admin-id',
      ['ADMIN'],
    );
    expect(result.roles).not.toContain('ADVISOR');
  });

  it('throws BusinessRuleError when removing the last role', async () => {
    mockedRepo.findById.mockResolvedValue(makeUser({ roles: [{ role: { name: 'USER' } }] }));

    await expect(
      usersService.removeRole('user-id-1', 'USER', 'admin-id', ['ADMIN']),
    ).rejects.toThrow(BusinessRuleError);
  });
});

// ─── deleteUser ───────────────────────────────────────

describe('usersService.deleteUser', () => {
  beforeEach(() => vi.clearAllMocks());

  it('soft-deletes a user', async () => {
    mockedRepo.findById.mockResolvedValue(makeUser());
    mockedRepo.softDelete.mockResolvedValue(undefined);

    await expect(usersService.deleteUser('user-id-1', 'super-id')).resolves.toBeUndefined();
    expect(mockedRepo.softDelete).toHaveBeenCalledWith('user-id-1');
  });

  it('throws BusinessRuleError when actor deletes themselves', async () => {
    await expect(usersService.deleteUser('actor-id', 'actor-id')).rejects.toThrow(
      BusinessRuleError,
    );
  });

  it('throws AuthorizationError when deleting a SUPER_ADMIN', async () => {
    mockedRepo.findById.mockResolvedValue(
      makeUser({ roles: [{ role: { name: 'SUPER_ADMIN' } }] }),
    );
    await expect(usersService.deleteUser('super-id', 'admin-id')).rejects.toThrow(
      AuthorizationError,
    );
  });
});

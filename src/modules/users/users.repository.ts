import type { Prisma, UserStatus, RoleName } from '@prisma/client';
import { prisma } from '../../config/database.js';

export interface UserWithRoles {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  status: UserStatus;
  emailVerifiedAt: Date | null;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  roles: { role: { name: string } }[];
}

export interface FindUsersParams {
  page: number;
  limit: number;
  search?: string;
  status?: UserStatus;
  role?: RoleName;
  sortBy: string;
  sortOrder: 'asc' | 'desc';
}

const userSelect = {
  id: true,
  email: true,
  firstName: true,
  lastName: true,
  phone: true,
  status: true,
  emailVerifiedAt: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
  roles: {
    select: { role: { select: { name: true } } },
  },
} satisfies Prisma.UserSelect;

export const usersRepository = {
  async findById(id: string): Promise<UserWithRoles | null> {
    return prisma.user.findFirst({
      where: { id, deletedAt: null },
      select: userSelect,
    });
  },

  async findByEmail(email: string): Promise<UserWithRoles | null> {
    return prisma.user.findFirst({
      where: { email: email.toLowerCase(), deletedAt: null },
      select: userSelect,
    });
  },

  async findMany(params: FindUsersParams): Promise<{ users: UserWithRoles[]; total: number }> {
    const { page, limit, search, status, role, sortBy, sortOrder } = params;
    const skip = (page - 1) * limit;

    const where: Prisma.UserWhereInput = {
      deletedAt: null,
      ...(status && { status }),
      ...(role && { roles: { some: { role: { name: role } } } }),
      ...(search && {
        OR: [
          { email: { contains: search, mode: 'insensitive' } },
          { firstName: { contains: search, mode: 'insensitive' } },
          { lastName: { contains: search, mode: 'insensitive' } },
        ],
      }),
    };

    const validSortFields: Record<string, Prisma.UserOrderByWithRelationInput> = {
      createdAt: { createdAt: sortOrder },
      email: { email: sortOrder },
      lastName: { lastName: sortOrder },
      lastLoginAt: { lastLoginAt: sortOrder },
    };

    const orderBy = [validSortFields[sortBy] ?? { createdAt: 'desc' as const }, { id: 'asc' as const }];

    const [users, total] = await prisma.$transaction([
      prisma.user.findMany({
        where,
        select: userSelect,
        orderBy,
        skip,
        take: limit,
      }),
      prisma.user.count({ where }),
    ]);

    return { users, total };
  },

  async updateProfile(
    id: string,
    data: { firstName?: string; lastName?: string; phone?: string | null },
  ): Promise<UserWithRoles> {
    return prisma.user.update({
      where: { id },
      data,
      select: userSelect,
    });
  },

  async updateStatus(id: string, status: UserStatus): Promise<UserWithRoles> {
    return prisma.user.update({
      where: { id },
      data: { status },
      select: userSelect,
    });
  },

  async softDelete(id: string): Promise<void> {
    await prisma.user.update({
      where: { id },
      data: {
        deletedAt: new Date(),
        status: 'INACTIVE',
        email: `deleted_${id}@deleted.invalid`, // frees the address for re-registration
      },
    });
  },

  async findRoleByName(name: RoleName): Promise<{ id: string; name: string } | null> {
    return prisma.role.findUnique({ where: { name } });
  },

  /** Active accounts that currently hold SUPER_ADMIN (to never leave the system without one). */
  async countActiveSuperAdmins(): Promise<number> {
    return prisma.user.count({
      where: { deletedAt: null, status: 'ACTIVE', roles: { some: { role: { name: 'SUPER_ADMIN' } } } },
    });
  },

  async assignRole(userId: string, roleId: string): Promise<void> {
    await prisma.userRole.create({ data: { userId, roleId } });
  },

  async removeRole(userId: string, roleId: string): Promise<void> {
    await prisma.userRole.deleteMany({ where: { userId, roleId } });
  },

  async hasRole(userId: string, roleName: RoleName): Promise<boolean> {
    const count = await prisma.userRole.count({
      where: {
        userId,
        role: { name: roleName },
      },
    });
    return count > 0;
  },
};

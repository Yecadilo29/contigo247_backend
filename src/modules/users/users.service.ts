import type { RoleName, UserStatus } from '@prisma/client';
import { logger } from '../../config/logger.js';
import {
  NotFoundError,
  ConflictError,
  AuthorizationError,
  BusinessRuleError,
} from '../../common/errors/AppError.js';
import { recordAudit } from '../../middlewares/auditLogger.js';
import type { Request } from 'express';
import { authRepository } from '../auth/auth.repository.js';
import { usersRepository } from './users.repository.js';
import type {
  UpdateProfileDtoType,
  UpdateUserStatusDtoType,
  AssignRoleDtoType,
  ListUsersQueryDtoType,
  UserResponse,
} from './users.dto.js';

// ─── Mapper ───────────────────────────────────────────

function toUserResponse(user: {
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
}): UserResponse {
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    phone: user.phone,
    status: user.status,
    roles: user.roles.map((ur) => ur.role.name),
    emailVerifiedAt: user.emailVerifiedAt?.toISOString() ?? null,
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

// ─── Privilege rules ──────────────────────────────────
//
//  - SUPER_ADMIN accounts can't be suspended or deleted by anyone through the API.
//  - Only a SUPER_ADMIN can touch (suspend, delete, change roles of) an ADMIN, or grant/remove ADMIN/SUPER_ADMIN.
//  - Nobody changes their own roles (no self-promotion).

const PRIVILEGED: RoleName[] = ['ADMIN', 'SUPER_ADMIN'];

const hasAny = (roles: string[], wanted: RoleName[]): boolean => roles.some((r) => (wanted as string[]).includes(r));

function assertCanManageTarget(targetRoles: string[], actorRoles: string[], action: string): void {
  if (targetRoles.includes('SUPER_ADMIN')) {
    throw new AuthorizationError(`No se puede ${action} una cuenta SUPER_ADMIN`);
  }
  if (targetRoles.includes('ADMIN') && !actorRoles.includes('SUPER_ADMIN')) {
    throw new AuthorizationError(`Solo un SUPER_ADMIN puede ${action} una cuenta de administrador`);
  }
}

// ─── Service ─────────────────────────────────────────

export const usersService = {
  // ── Get own profile ──────────────────────────────────

  async getProfile(userId: string): Promise<UserResponse> {
    const user = await usersRepository.findById(userId);
    if (!user) throw new NotFoundError('Usuario');
    return toUserResponse(user);
  },

  // ── Update own profile ────────────────────────────────

  async updateProfile(
    userId: string,
    dto: UpdateProfileDtoType,
    req?: Request,
  ): Promise<UserResponse> {
    const user = await usersRepository.findById(userId);
    if (!user) throw new NotFoundError('Usuario');

    const updated = await usersRepository.updateProfile(userId, {
      firstName: dto.firstName,
      lastName: dto.lastName,
      phone: dto.phone,
    });

    recordAudit({
      userId,
      action: 'UPDATE',
      resourceType: 'USER',
      resourceId: userId,
      detail: { fields: Object.keys(dto) },
      req,
    });

    logger.info({ userId }, 'User profile updated');
    return toUserResponse(updated);
  },

  // ── Admin: List all users ─────────────────────────────

  async listUsers(
    actorId: string,
    query: ListUsersQueryDtoType,
    req?: Request,
  ): Promise<{ items: UserResponse[]; total: number; page: number; limit: number }> {
    const { users, total } = await usersRepository.findMany({
      page: query.page,
      limit: query.limit,
      search: query.search,
      status: query.status as UserStatus | undefined,
      role: query.role as RoleName | undefined,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
    });

    recordAudit({ userId: actorId, action: 'READ', resourceType: 'USER_LIST', detail: { search: Boolean(query.search) }, req });

    return { items: users.map(toUserResponse), total, page: query.page, limit: query.limit };
  },

  // ── Admin: Get user by ID ─────────────────────────────

  async getUserById(
    actorId: string,
    targetId: string,
    req?: Request,
  ): Promise<UserResponse> {
    const user = await usersRepository.findById(targetId);
    if (!user) throw new NotFoundError('Usuario');

    recordAudit({
      userId: actorId,
      action: 'READ',
      resourceType: 'USER',
      resourceId: targetId,
      req,
    });

    return toUserResponse(user);
  },

  // ── Admin: Update user status ─────────────────────────

  async updateUserStatus(
    targetId: string,
    dto: UpdateUserStatusDtoType,
    actorId: string,
    actorRoles: string[],
    req?: Request,
  ): Promise<UserResponse> {
    if (targetId === actorId) {
      throw new BusinessRuleError('No puedes cambiar el estado de tu propia cuenta', 'SELF_STATUS_CHANGE');
    }

    const user = await usersRepository.findById(targetId);
    if (!user) throw new NotFoundError('Usuario');

    assertCanManageTarget(
      user.roles.map((ur) => ur.role.name),
      actorRoles,
      'cambiar el estado de',
    );

    // Activating someone who never verified their email would skip the verification step
    if (dto.status === 'ACTIVE' && !user.emailVerifiedAt) {
      throw new BusinessRuleError('La cuenta aún no ha verificado su correo', 'EMAIL_NOT_VERIFIED');
    }

    const updated = await usersRepository.updateStatus(targetId, dto.status as UserStatus);

    // A suspended/inactive account must not keep refreshing its session
    if (dto.status !== 'ACTIVE') await authRepository.revokeAllUserRefreshTokens(targetId);

    recordAudit({
      userId: actorId,
      action: 'STATUS_CHANGE',
      resourceType: 'USER',
      resourceId: targetId,
      detail: { from: user.status, to: dto.status, reason: dto.reason },
      req,
    });

    logger.info({ targetId, actorId, status: dto.status }, 'User status changed');
    return toUserResponse(updated);
  },

  // ── Admin: Assign role ────────────────────────────────

  async assignRole(
    targetId: string,
    dto: AssignRoleDtoType,
    actorId: string,
    actorRoles: string[],
    req?: Request,
  ): Promise<UserResponse> {
    if (targetId === actorId) {
      throw new BusinessRuleError('No puedes modificar tus propios roles', 'SELF_ROLE_CHANGE');
    }

    const user = await usersRepository.findById(targetId);
    if (!user) throw new NotFoundError('Usuario');

    const targetRoles = user.roles.map((ur) => ur.role.name);
    if (targetRoles.includes('SUPER_ADMIN') && !actorRoles.includes('SUPER_ADMIN')) {
      throw new AuthorizationError('Solo un SUPER_ADMIN puede modificar a otro SUPER_ADMIN');
    }
    if (PRIVILEGED.includes(dto.role as RoleName) && !actorRoles.includes('SUPER_ADMIN')) {
      throw new AuthorizationError('Solo un SUPER_ADMIN puede asignar roles de administrador');
    }
    if (targetRoles.includes('ADMIN') && !actorRoles.includes('SUPER_ADMIN')) {
      throw new AuthorizationError('Solo un SUPER_ADMIN puede modificar a un administrador');
    }
    if (targetRoles.includes(dto.role)) {
      throw new ConflictError(`El usuario ya tiene el rol ${dto.role}`);
    }

    const role = await usersRepository.findRoleByName(dto.role);
    if (!role) throw new NotFoundError('Rol');

    await usersRepository.assignRole(targetId, role.id);

    recordAudit({
      userId: actorId,
      action: 'ROLE_CHANGE',
      resourceType: 'USER',
      resourceId: targetId,
      detail: { action: 'assign', role: dto.role },
      req,
    });
    logger.info({ targetId, actorId, role: dto.role }, 'Role assigned');

    const updated = await usersRepository.findById(targetId);
    if (!updated) throw new NotFoundError('Usuario');
    return toUserResponse(updated);
  },

  // ── Admin: Remove role ────────────────────────────────

  async removeRole(
    targetId: string,
    roleName: RoleName,
    actorId: string,
    actorRoles: string[],
    req?: Request,
  ): Promise<UserResponse> {
    if (targetId === actorId) {
      throw new BusinessRuleError('No puedes modificar tus propios roles', 'SELF_ROLE_CHANGE');
    }

    const user = await usersRepository.findById(targetId);
    if (!user) throw new NotFoundError('Usuario');

    const targetRoles = user.roles.map((ur) => ur.role.name);
    if (!targetRoles.includes(roleName)) throw new NotFoundError('Rol');

    const touchesPrivileged = hasAny(targetRoles, PRIVILEGED) || PRIVILEGED.includes(roleName);
    if (touchesPrivileged && !actorRoles.includes('SUPER_ADMIN')) {
      throw new AuthorizationError('Solo un SUPER_ADMIN puede modificar roles de administrador');
    }

    if (targetRoles.length === 1) {
      throw new BusinessRuleError('No se puede quitar el último rol de un usuario', 'LAST_ROLE_REMOVAL');
    }

    if (roleName === 'SUPER_ADMIN' && (await usersRepository.countActiveSuperAdmins()) <= 1) {
      throw new BusinessRuleError('Debe existir al menos un SUPER_ADMIN activo', 'LAST_SUPER_ADMIN');
    }

    const role = await usersRepository.findRoleByName(roleName);
    if (!role) throw new NotFoundError('Rol');

    await usersRepository.removeRole(targetId, role.id);

    recordAudit({
      userId: actorId,
      action: 'ROLE_CHANGE',
      resourceType: 'USER',
      resourceId: targetId,
      detail: { action: 'remove', role: roleName },
      req,
    });
    logger.info({ targetId, actorId, role: roleName }, 'Role removed');

    const updated = await usersRepository.findById(targetId);
    if (!updated) throw new NotFoundError('Usuario');
    return toUserResponse(updated);
  },

  // ── Admin: Soft-delete user ───────────────────────────

  async deleteUser(
    targetId: string,
    actorId: string,
    actorRoles: string[],
    req?: Request,
  ): Promise<void> {
    if (targetId === actorId) {
      throw new BusinessRuleError('No puedes eliminar tu propia cuenta desde este endpoint', 'SELF_DELETE');
    }

    const user = await usersRepository.findById(targetId);
    if (!user) throw new NotFoundError('Usuario');

    assertCanManageTarget(
      user.roles.map((ur) => ur.role.name),
      actorRoles,
      'eliminar',
    );

    await usersRepository.softDelete(targetId);
    await authRepository.revokeAllUserRefreshTokens(targetId);

    // The address itself is personal data: only the id goes to the audit trail
    recordAudit({ userId: actorId, action: 'DELETE', resourceType: 'USER', resourceId: targetId, req });
    logger.info({ targetId, actorId }, 'User soft-deleted');
  },
};

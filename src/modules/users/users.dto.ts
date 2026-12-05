import { z } from 'zod';

// ─── Update Profile (self) ────────────────────────────
export const UpdateProfileDto = z
  .object({
    firstName: z.string().min(2, 'El nombre es muy corto').max(100).trim().optional(),
    lastName: z.string().min(2, 'El apellido es muy corto').max(100).trim().optional(),
    phone: z
      .string()
      .regex(/^\+?[0-9]{7,15}$/, 'Número de teléfono inválido')
      .optional()
      .nullable(),
  })
  .strict();
export type UpdateProfileDtoType = z.infer<typeof UpdateProfileDto>;

// ─── Admin: Update User Status ────────────────────────
export const UpdateUserStatusDto = z.object({
  status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED']),
  reason: z.string().max(500).trim().optional(),
});
export type UpdateUserStatusDtoType = z.infer<typeof UpdateUserStatusDto>;

// ─── Admin: Assign / Remove Role ─────────────────────
export const AssignRoleDto = z.object({
  role: z.enum(['USER', 'ADVISOR', 'ADMIN', 'SUPER_ADMIN']),
});
export const RoleParam = z.enum(['USER', 'ADVISOR', 'ADMIN', 'SUPER_ADMIN']);

export type AssignRoleDtoType = z.infer<typeof AssignRoleDto>;

// ─── List Users Query (admin) ─────────────────────────
export const ListUsersQueryDto = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().max(100).trim().optional(),
  status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED', 'PENDING_VERIFICATION']).optional(),
  role: z.enum(['USER', 'ADVISOR', 'ADMIN', 'SUPER_ADMIN']).optional(),
  sortBy: z.enum(['createdAt', 'email', 'lastName', 'lastLoginAt']).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});
export type ListUsersQueryDtoType = z.infer<typeof ListUsersQueryDto>;

// ─── User Response ────────────────────────────────────
export interface UserResponse {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  status: string;
  roles: string[];
  emailVerifiedAt: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

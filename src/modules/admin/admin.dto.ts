import { z } from 'zod';

// ─── Dashboard / Stats DTOs ───────────────────────────

export const StatsRangeQueryDto = z.object({
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});

export type StatsRangeQueryDto = z.infer<typeof StatsRangeQueryDto>;

export const AuditLogQueryDto = z.object({
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(50),
  userId: z.string().uuid().optional(),
  entity: z.string().max(100).optional(),
  action: z
    .enum([
      'CREATE',
      'READ',
      'UPDATE',
      'DELETE',
      'LOGIN',
      'LOGOUT',
      'LOGIN_FAILED',
      'PASSWORD_CHANGE',
      'PASSWORD_RESET',
      'EMAIL_VERIFY',
      'ROLE_CHANGE',
      'STATUS_CHANGE',
      'DOCUMENT_UPLOAD',
      'DOCUMENT_DOWNLOAD',
      'DOCUMENT_DELETE',
      'EXPORT',
      'SUBMIT',
      'CANCEL',
      'TRANSITION',
      'CLOSE',
      'ADMIN_ACCESS',
    ])
    .optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});

export type AuditLogQueryDto = z.infer<typeof AuditLogQueryDto>;

export const CreateCategoryDto = z.object({
  name: z
    .string({ required_error: 'El nombre es requerido' })
    .min(2, 'El nombre debe tener al menos 2 caracteres')
    .max(100)
    .trim(),
  description: z.string().max(500).trim().optional(),
  isActive: z.boolean().optional().default(true),
  sortOrder: z.number().int().min(0).max(10000).optional(),
});

export type CreateCategoryDto = z.infer<typeof CreateCategoryDto>;

export const UpdateCategoryDto = CreateCategoryDto.partial()
  .extend({ isActive: z.boolean().optional() })
  .refine((v) => Object.keys(v).length > 0, { message: 'Indica al menos un campo para actualizar' });

export type UpdateCategoryDto = z.infer<typeof UpdateCategoryDto>;

// ─── Response Interfaces ──────────────────────────────

export interface DashboardStats {
  users: {
    total: number;
    active: number;
    newThisMonth: number;
  };
  requests: {
    total: number;
    open: number;        // non-terminal
    resolvedThisMonth: number;
    avgResolutionDays: number | null;
  };
  appointments: {
    total: number;
    scheduled: number;
    completedThisMonth: number;
  };
  documents: {
    total: number;
    uploadedThisMonth: number;
  };
  supportCases: {
    total: number;
    open: number;
    closedThisMonth: number;
  };
}

export interface AuditLogEntry {
  id: string;
  userId: string | null;
  action: string;
  entity: string | null;
  entityId: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  detail: unknown;
  createdAt: Date;
}

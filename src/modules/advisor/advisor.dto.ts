import { z } from 'zod';

// ─── DTOs ─────────────────────────────────────────────

export const ListAdvisorRequestsQueryDto = z.object({
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  status: z
    .enum([
      'DRAFT',
      'SUBMITTED',
      'IN_REVIEW',
      'IN_PROGRESS',
      'WAITING_USER',
      'WAITING_PROVIDER',
      'RESOLVED',
      'CLOSED',
      'CANCELLED',
    ])
    .optional(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
  categoryId: z.string().uuid().optional(),
  search: z.string().max(100).optional(),
  /** Filter to requests assigned to this advisor specifically */
  assignedToMe: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
});

export type ListAdvisorRequestsQueryDto = z.infer<typeof ListAdvisorRequestsQueryDto>;

export const AssignRequestDto = z.object({
  advisorId: z.string().uuid('ID de asesor inválido'),
});

export type AssignRequestDto = z.infer<typeof AssignRequestDto>;

export const SupportCaseStatusEnum = z.enum([
  'OPEN',
  'IN_PROGRESS',
  'PENDING_USER',
  'RESOLVED',
  'CLOSED',
]);

export const SupportCaseTypeEnum = z.enum([
  'GENERAL_INQUIRY',
  'COMPLAINT',
  'FOLLOW_UP',
  'EMERGENCY',
  'AUTHORIZATION',
  'REFERRAL',
]);

export const CreateSupportCaseDto = z.object({
  userId: z.string().uuid('ID de usuario inválido'),
  requestId: z.string().uuid().optional(),
  type: SupportCaseTypeEnum,
  subject: z
    .string({ required_error: 'El asunto es requerido' })
    .min(5, 'El asunto debe tener al menos 5 caracteres')
    .max(200, 'El asunto no puede superar 200 caracteres')
    .trim(),
  description: z
    .string({ required_error: 'La descripción es requerida' })
    .min(10, 'La descripción debe tener al menos 10 caracteres')
    .trim(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional().default('MEDIUM'),
});

export type CreateSupportCaseDto = z.infer<typeof CreateSupportCaseDto>;

// Owner and linked request are fixed at creation; closing has its own endpoint (it requires a resolution)
export const UpdateSupportCaseDto = CreateSupportCaseDto.partial()
  .omit({ userId: true, requestId: true })
  .extend({ status: z.enum(['OPEN', 'IN_PROGRESS', 'PENDING_USER', 'RESOLVED']).optional() });

export type UpdateSupportCaseDto = z.infer<typeof UpdateSupportCaseDto>;

export const CloseSupportCaseDto = z.object({
  resolution: z
    .string({ required_error: 'La resolución es requerida' })
    .min(10, 'La resolución debe tener al menos 10 caracteres')
    .max(2000)
    .trim(),
});

export type CloseSupportCaseDto = z.infer<typeof CloseSupportCaseDto>;

export const ListSupportCasesQueryDto = z.object({
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  status: SupportCaseStatusEnum.optional(),
  type: SupportCaseTypeEnum.optional(),
  assignedToMe: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  userId: z.string().uuid().optional(),
});

export type ListSupportCasesQueryDto = z.infer<typeof ListSupportCasesQueryDto>;

// ─── Response Interfaces ──────────────────────────────

export interface SupportCaseResponse {
  id: string;
  userId: string;
  advisorId: string | null;
  requestId: string | null;
  type: string;
  status: string;
  priority: string;
  subject: string;
  description: string;
  resolution: string | null;
  resolvedAt: Date | null;
  closedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

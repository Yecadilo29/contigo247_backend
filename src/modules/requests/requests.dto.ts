import { z } from 'zod';

// ─── Enums (mirror Prisma) ─────────────────────────────

export const RequestStatusEnum = z.enum([
  'DRAFT',
  'SUBMITTED',
  'IN_REVIEW',
  'IN_PROGRESS',
  'WAITING_USER',
  'WAITING_PROVIDER',
  'RESOLVED',
  'CLOSED',
  'CANCELLED',
]);

export const RequestPriorityEnum = z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']);

// ─── DTOs ─────────────────────────────────────────────

export const CreateRequestDto = z.object({
  title: z
    .string({ required_error: 'El título es requerido' })
    .min(5, 'El título debe tener al menos 5 caracteres')
    .max(200, 'El título no puede superar 200 caracteres')
    .trim(),
  description: z
    .string({ required_error: 'La descripción es requerida' })
    .min(10, 'La descripción debe tener al menos 10 caracteres')
    .trim(),
  categoryId: z.string({ required_error: 'La categoría es requerida' }).uuid('ID de categoría inválido'),
  beneficiaryId: z.string().uuid('ID de beneficiario inválido').optional(),
  priority: RequestPriorityEnum.optional().default('MEDIUM'),
});

export type CreateRequestDto = z.infer<typeof CreateRequestDto>;

export const UpdateRequestDto = z.object({
  title: z.string().min(5).max(200).trim().optional(),
  description: z.string().min(10).trim().optional(),
  beneficiaryId: z.string().uuid().nullable().optional(),
  priority: RequestPriorityEnum.optional(),
});

export type UpdateRequestDto = z.infer<typeof UpdateRequestDto>;

export const TransitionRequestDto = z.object({
  note: z.string().max(500, 'La nota no puede superar 500 caracteres').optional(),
});

export type TransitionRequestDto = z.infer<typeof TransitionRequestDto>;

/** The target status comes from the URL, so it is validated like any other input. */
export const TransitionTargetParam = RequestStatusEnum;

export const CancelRequestDto = z.object({
  reason: z.string().max(500, 'La razón no puede superar 500 caracteres').optional(),
});

export type CancelRequestDto = z.infer<typeof CancelRequestDto>;

export const AddCommentDto = z.object({
  content: z
    .string({ required_error: 'El contenido del comentario es requerido' })
    .min(1, 'El comentario no puede estar vacío')
    .max(2000, 'El comentario no puede superar 2000 caracteres')
    .trim(),
  isInternal: z.boolean().optional().default(false),
});

export type AddCommentDto = z.infer<typeof AddCommentDto>;

export const ListRequestsQueryDto = z.object({
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  status: RequestStatusEnum.optional(),
  priority: RequestPriorityEnum.optional(),
  categoryId: z.string().uuid().optional(),
  search: z.string().max(100).trim().optional(),
  sortBy: z.enum(['createdAt', 'updatedAt', 'priority']).optional().default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).optional().default('desc'),
});

export type ListRequestsQueryDto = z.infer<typeof ListRequestsQueryDto>;

// ─── Response Interfaces ──────────────────────────────

export interface RequestResponse {
  id: string;
  userId: string;
  requesterName: string | null;
  beneficiaryId: string | null;
  categoryId: string;
  categoryName: string;
  title: string;
  description: string;
  status: string;
  priority: string;
  assignedToId: string | null;
  assignedToName: string | null;
  resolvedAt: Date | null;
  closedAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  commentsCount: number;
  documentsCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CommentResponse {
  id: string;
  requestId: string;
  authorId: string;
  authorName: string;
  content: string;
  isInternal: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface TimelineResponse {
  id: string;
  requestId: string;
  actorId: string | null;
  actorName: string;
  fromStatus: string | null;
  toStatus: string;
  note: string | null;
  createdAt: Date;
}

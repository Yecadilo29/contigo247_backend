import { z } from 'zod';

// ─── Enums (mirror Prisma) ─────────────────────────────

export const AppointmentStatusEnum = z.enum([
  'SCHEDULED',
  'CONFIRMED',
  'CANCELLED',
  'COMPLETED',
  'NO_SHOW',
]);

export const AppointmentTypeEnum = z.enum([
  'IN_PERSON',
  'PHONE',
  'VIDEO',
  'HOME_VISIT',
]);

// ─── DTOs ─────────────────────────────────────────────

export const CreateAppointmentDto = z.object({
  requestId: z.string().uuid('ID de solicitud inválido').optional(),
  beneficiaryId: z.string().uuid('ID de beneficiario inválido').optional(),
  providerId: z.string().uuid('ID de proveedor inválido').optional(),
  type: AppointmentTypeEnum,
  title: z
    .string({ required_error: 'El título es requerido' })
    .min(5, 'El título debe tener al menos 5 caracteres')
    .max(200, 'El título no puede superar 200 caracteres')
    .trim(),
  description: z.string().max(1000).trim().optional(),
  scheduledAt: z
    .string({ required_error: 'La fecha de la cita es requerida' })
    .datetime({ message: 'Formato de fecha inválido (ISO 8601 requerido)' }),
  durationMinutes: z
    .number()
    .int()
    .min(15, 'La duración mínima es 15 minutos')
    .max(240, 'La duración máxima es 240 minutos')
    .optional()
    .default(30),
  location: z.string().max(300).trim().optional(),
  meetingUrl: z.string().url('URL de reunión inválida').optional(),
  notes: z.string().max(1000).trim().optional(),
});

export type CreateAppointmentDto = z.infer<typeof CreateAppointmentDto>;

// Links to requests/beneficiaries/providers are fixed at creation; editing them would need re-validation
export const UpdateAppointmentDto = CreateAppointmentDto.partial().omit({
  requestId: true,
  beneficiaryId: true,
  providerId: true,
});

export type UpdateAppointmentDto = z.infer<typeof UpdateAppointmentDto>;

export const CancelAppointmentDto = z.object({
  cancelReason: z
    .string()
    .max(500, 'La razón de cancelación no puede superar 500 caracteres')
    .optional(),
});

export type CancelAppointmentDto = z.infer<typeof CancelAppointmentDto>;

export const ListAppointmentsQueryDto = z.object({
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  status: AppointmentStatusEnum.optional(),
  type: AppointmentTypeEnum.optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  requestId: z.string().uuid().optional(),
  order: z.enum(['asc', 'desc']).optional().default('asc'),
});

export type ListAppointmentsQueryDto = z.infer<typeof ListAppointmentsQueryDto>;

// ─── Response Interface ───────────────────────────────

export interface AppointmentResponse {
  id: string;
  requestId: string | null;
  userId: string;
  beneficiaryId: string | null;
  providerId: string | null;
  type: string;
  status: string;
  title: string;
  description: string | null;
  scheduledAt: Date;
  durationMinutes: number;
  providerName: string | null;
  location: string | null;
  meetingUrl: string | null;
  notes: string | null;
  cancelReason: string | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

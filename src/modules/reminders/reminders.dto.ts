import { z } from 'zod';

// ─── Enums (mirror Prisma) ─────────────────────────────

export const ReminderStatusEnum = z.enum(['PENDING', 'SENT', 'FAILED', 'CANCELLED']);
export const ReminderTypeEnum = z.enum(['EMAIL', 'SMS', 'PUSH', 'IN_APP']);

// ─── DTOs ─────────────────────────────────────────────

export const CreateReminderDto = z
  .object({
    appointmentId: z.string().uuid('ID de cita inválido').optional(),
    type: ReminderTypeEnum,
    title: z
      .string({ required_error: 'El título es requerido' })
      .min(3, 'El título debe tener al menos 3 caracteres')
      .max(200, 'El título no puede superar 200 caracteres')
      .trim(),
    message: z
      .string({ required_error: 'El mensaje es requerido' })
      .min(5, 'El mensaje debe tener al menos 5 caracteres')
      .max(1000, 'El mensaje no puede superar 1000 caracteres')
      .trim(),
    scheduledAt: z
      .string({ required_error: 'La fecha del recordatorio es requerida' })
      .datetime({ message: 'Formato de fecha inválido (ISO 8601 requerido)' }),
  })
  .superRefine((data, ctx) => {
    const scheduled = new Date(data.scheduledAt);
    if (scheduled <= new Date()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'La fecha del recordatorio debe ser en el futuro',
        path: ['scheduledAt'],
      });
    }
  });

export type CreateReminderDto = z.infer<typeof CreateReminderDto>;

export const UpdateReminderDto = z
  .object({
    type: ReminderTypeEnum.optional(),
    title: z.string().min(3).max(200).trim().optional(),
    message: z.string().min(5).max(1000).trim().optional(),
    scheduledAt: z.string().datetime().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.scheduledAt) {
      const scheduled = new Date(data.scheduledAt);
      if (scheduled <= new Date()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'La fecha del recordatorio debe ser en el futuro',
          path: ['scheduledAt'],
        });
      }
    }
  });

export type UpdateReminderDto = z.infer<typeof UpdateReminderDto>;

export const ListRemindersQueryDto = z.object({
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  status: ReminderStatusEnum.optional(),
  type: ReminderTypeEnum.optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  appointmentId: z.string().uuid().optional(),
});

export type ListRemindersQueryDto = z.infer<typeof ListRemindersQueryDto>;

// ─── Response Interface ────────────────────────────────

export interface ReminderResponse {
  id: string;
  appointmentId: string | null;
  userId: string;
  type: string;
  status: string;
  title: string;
  message: string;
  scheduledAt: Date;
  sentAt: Date | null;
  failedAt: Date | null;
  failReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

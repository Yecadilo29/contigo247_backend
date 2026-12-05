import { z } from 'zod';

// ─── Enums (mirror Prisma) ─────────────────────────────

export const NotificationChannelEnum = z.enum(['EMAIL', 'SMS', 'PUSH', 'IN_APP']);

export const NotificationTypeEnum = z.enum([
  'REQUEST_STATUS_CHANGE',
  'APPOINTMENT_REMINDER',
  'APPOINTMENT_CANCELLED',
  'APPOINTMENT_CONFIRMED',
  'DOCUMENT_UPLOADED',
  'COMMENT_ADDED',
  'CASE_ASSIGNED',
  'CASE_UPDATED',
  'SYSTEM',
]);

// ─── DTOs ─────────────────────────────────────────────

export const ListNotificationsQueryDto = z.object({
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  isRead: z
    .string()
    .optional()
    .transform((v) => (v === 'true' ? true : v === 'false' ? false : undefined)),
  channel: NotificationChannelEnum.optional(),
  type: NotificationTypeEnum.optional(),
});

export type ListNotificationsQueryDto = z.infer<typeof ListNotificationsQueryDto>;

export const MarkReadDto = z.object({
  ids: z
    .array(z.string().uuid())
    .min(1, 'Debe indicar al menos un ID')
    .max(100, 'No puede marcar más de 100 notificaciones a la vez'),
});

export type MarkReadDto = z.infer<typeof MarkReadDto>;

// ─── Internal send payload ────────────────────────────

export interface SendNotificationPayload {
  userId: string;
  channel: 'EMAIL' | 'SMS' | 'PUSH' | 'IN_APP';
  type:
    | 'REQUEST_STATUS_CHANGE'
    | 'APPOINTMENT_REMINDER'
    | 'APPOINTMENT_CANCELLED'
    | 'APPOINTMENT_CONFIRMED'
    | 'DOCUMENT_UPLOADED'
    | 'COMMENT_ADDED'
    | 'CASE_ASSIGNED'
    | 'CASE_UPDATED'
    | 'SYSTEM';
  title: string;
  body: string;
  /** Reference to the triggering entity */
  refType?: string;
  refId?: string;
  metadata?: Record<string, unknown>;
}

// ─── Response Interface ────────────────────────────────

export interface NotificationResponse {
  id: string;
  userId: string;
  channel: string;
  type: string;
  title: string;
  body: string;
  isRead: boolean;
  readAt: Date | null;
  refType: string | null;
  refId: string | null;
  sentAt: Date | null;
  failedAt: Date | null;
  failReason: string | null;
  createdAt: Date;
}

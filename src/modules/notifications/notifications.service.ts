import { notificationsRepository } from './notifications.repository.js';
import type {
  SendNotificationPayload,
  ListNotificationsQueryDto,
  MarkReadDto,
  NotificationResponse,
} from './notifications.dto.js';
import { NotFoundError } from '../../common/errors/AppError.js';
import { logger } from '../../config/logger.js';
import { sendEmail } from './providers/email.provider.js';
import { sendSms } from './providers/sms.provider.js';
import { sendPush } from './providers/push.provider.js';
import { sendInApp } from './providers/inapp.provider.js';

// ─── Dispatcher ───────────────────────────────────────

/**
 * Stores the notification, hands it to the channel provider, and records the outcome.
 * `sentAt` is only set when the provider really accepted the message.
 * Resolves with whether it was delivered (callers such as the reminder scheduler need this).
 */
async function dispatch(payload: SendNotificationPayload): Promise<{ delivered: boolean; error?: string }> {
  const notification = await notificationsRepository.create({
    userId: payload.userId,
    channel: payload.channel,
    type: payload.type,
    title: payload.title,
    body: payload.body,
    refType: payload.refType,
    refId: payload.refId,
  });

  try {
    let result: { success: boolean; error?: string };
    switch (payload.channel) {
      case 'EMAIL':
        result = await sendEmail(payload);
        break;
      case 'SMS':
        result = await sendSms(payload);
        break;
      case 'PUSH':
        result = await sendPush(payload);
        break;
      case 'IN_APP':
        result = await sendInApp(payload);
        break;
      default:
        result = { success: false, error: 'Canal desconocido' };
    }

    if (result.success) {
      await notificationsRepository.markSent(notification.id);
      return { delivered: true };
    }

    const error = result.error ?? 'El proveedor rechazó el envío';
    await notificationsRepository.markFailed(notification.id, error);
    return { delivered: false, error };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    logger.error({ notificationId: notification.id, reason }, 'Notification dispatch failed');
    await notificationsRepository.markFailed(notification.id, reason);
    return { delivered: false, error: reason };
  }
}

// ─── Fire-and-forget helper ───────────────────────────
// Use this from other modules so a notification failure never blocks the main request path.
function send(payload: SendNotificationPayload): void {
  setImmediate(() => {
    dispatch(payload).catch((err: unknown) => {
      logger.error({ err, userId: payload.userId, type: payload.type }, 'Unhandled error in notification dispatch');
    });
  });
}

// ─── User-facing methods ──────────────────────────────

async function listForUser(userId: string, query: ListNotificationsQueryDto) {
  const { page, limit, ...filters } = query;
  const [{ data, total }, unreadCount] = await Promise.all([
    notificationsRepository.findMany({ page, limit, userId, ...filters }),
    notificationsRepository.countUnread(userId),
  ]);

  return { items: data, total, page, limit, unreadCount };
}

async function getById(notificationId: string, userId: string): Promise<NotificationResponse> {
  const notification = await notificationsRepository.findById(notificationId, userId);
  if (!notification) {
    throw new NotFoundError('Notificación no encontrada');
  }
  return notification;
}

async function markRead(userId: string, dto: MarkReadDto): Promise<{ updated: number }> {
  return { updated: await notificationsRepository.markRead(dto.ids, userId) };
}

async function markAllRead(userId: string): Promise<{ updated: number }> {
  return { updated: await notificationsRepository.markAllRead(userId) };
}

async function getUnreadCount(userId: string): Promise<{ unreadCount: number }> {
  return { unreadCount: await notificationsRepository.countUnread(userId) };
}

export const notificationsService = {
  send, // fire-and-forget — for use by other modules
  dispatch, // awaitable — for tests and scheduled jobs
  listForUser,
  getById,
  markRead,
  markAllRead,
  getUnreadCount,
};

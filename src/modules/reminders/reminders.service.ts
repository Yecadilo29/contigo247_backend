import { remindersRepository } from './reminders.repository.js';
import type {
  CreateReminderDto,
  UpdateReminderDto,
  ListRemindersQueryDto,
  ReminderResponse,
} from './reminders.dto.js';
import { NotFoundError, BusinessRuleError } from '../../common/errors/AppError.js';
import { notificationsService } from '../notifications/notifications.service.js';
import { logger } from '../../config/logger.js';

// Reminders are personal: every operation is scoped to the authenticated user,
// including for advisors and admins (they have no business reading other people's reminders).

async function create(userId: string, dto: CreateReminderDto): Promise<ReminderResponse> {
  if (dto.appointmentId && !(await remindersRepository.appointmentBelongsToUser(dto.appointmentId, userId))) {
    throw new NotFoundError('Cita no encontrada');
  }
  return remindersRepository.create({ ...dto, userId, scheduledAt: new Date(dto.scheduledAt) });
}

async function getById(reminderId: string, userId: string): Promise<ReminderResponse> {
  const reminder = await remindersRepository.findOwned(reminderId, userId);
  if (!reminder) throw new NotFoundError('Recordatorio no encontrado');
  return reminder;
}

async function list(userId: string, query: ListRemindersQueryDto) {
  const { page, limit, ...filters } = query;
  const { data, total } = await remindersRepository.findMany({ page, limit, ...filters, userId });
  return { items: data, total, page, limit };
}

async function update(reminderId: string, userId: string, dto: UpdateReminderDto): Promise<ReminderResponse> {
  const reminder = await getById(reminderId, userId);
  if (reminder.status !== 'PENDING') {
    throw new BusinessRuleError('Solo se pueden modificar recordatorios pendientes');
  }

  const applied = await remindersRepository.updatePending(reminderId, userId, {
    type: dto.type,
    title: dto.title,
    message: dto.message,
    scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : undefined,
  });
  if (!applied) throw new BusinessRuleError('El recordatorio ya fue enviado o cancelado');

  return getById(reminderId, userId);
}

async function cancel(reminderId: string, userId: string): Promise<void> {
  const reminder = await getById(reminderId, userId);
  if (reminder.status !== 'PENDING') {
    throw new BusinessRuleError('Solo se pueden cancelar recordatorios pendientes');
  }
  const applied = await remindersRepository.updatePending(reminderId, userId, { status: 'CANCELLED' });
  if (!applied) throw new BusinessRuleError('El recordatorio ya fue enviado o cancelado');
}

// ─── Scheduler entry point ────────────────────────────

const BATCH_SIZE = 50;

/**
 * Sends the reminders that are due. Each one is claimed atomically before sending,
 * and flipped to FAILED (with the reason) if the channel rejects it.
 */
async function dispatchDue(now: Date = new Date()): Promise<{ sent: number; failed: number }> {
  const ids = await remindersRepository.findDueIds(now, BATCH_SIZE);
  let sent = 0;
  let failed = 0;

  for (const id of ids) {
    const reminder = await remindersRepository.claim(id);
    if (!reminder) continue; // another tick/instance took it

    try {
      const result = await notificationsService.dispatch({
        userId: reminder.userId,
        channel: reminder.type,
        type: 'APPOINTMENT_REMINDER',
        title: reminder.title,
        body: reminder.message,
        refType: reminder.appointmentId ? 'Appointment' : 'Reminder',
        refId: reminder.appointmentId ?? reminder.id,
      });
      if (result.delivered) {
        sent += 1;
      } else {
        failed += 1;
        await remindersRepository.markFailed(id, result.error ?? 'Entrega fallida');
      }
    } catch (err) {
      failed += 1;
      const reason = err instanceof Error ? err.message : String(err);
      logger.error({ reminderId: id, reason }, 'Reminder dispatch error');
      await remindersRepository.markFailed(id, reason).catch(() => undefined);
    }
  }

  return { sent, failed };
}

export const remindersService = { create, getById, list, update, cancel, dispatchDue };

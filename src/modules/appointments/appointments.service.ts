import type { RoleName } from '@prisma/client';
import type { Request } from 'express';
import { appointmentsRepository } from './appointments.repository.js';
import type { AppointmentScope } from './appointments.repository.js';
import type {
  CreateAppointmentDto,
  UpdateAppointmentDto,
  CancelAppointmentDto,
  ListAppointmentsQueryDto,
  AppointmentResponse,
} from './appointments.dto.js';
import { NotFoundError, BusinessRuleError, ConflictError } from '../../common/errors/AppError.js';
import { recordAudit } from '../../middlewares/auditLogger.js';
import { notificationsService } from '../notifications/notifications.service.js';
import { remindersRepository } from '../reminders/reminders.repository.js';
import { logger } from '../../config/logger.js';

// ─── Helpers ──────────────────────────────────────────

function scopeFor(actorId: string, roles: RoleName[]): AppointmentScope {
  if (roles.some((r) => r === 'ADMIN' || r === 'SUPER_ADMIN')) return { kind: 'all' };
  if (roles.includes('ADVISOR')) return { kind: 'advisor', advisorId: actorId };
  return { kind: 'owner', userId: actorId };
}

interface AppointmentRow {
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
  location: string | null;
  meetingUrl: string | null;
  notes: string | null;
  cancelReason: string | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  provider?: { id: string; name: string } | null;
}

function toResponse(a: AppointmentRow): AppointmentResponse {
  return {
    id: a.id,
    requestId: a.requestId,
    userId: a.userId,
    beneficiaryId: a.beneficiaryId,
    providerId: a.providerId,
    type: a.type,
    status: a.status,
    title: a.title,
    description: a.description,
    scheduledAt: a.scheduledAt,
    durationMinutes: a.durationMinutes,
    providerName: a.provider?.name ?? null,
    location: a.location,
    meetingUrl: a.meetingUrl,
    notes: a.notes,
    cancelReason: a.cancelReason,
    completedAt: a.completedAt,
    cancelledAt: a.cancelledAt,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  };
}

// ─── Automatic reminders ──────────────────────────────

/** How long before the appointment each reminder fires. The appointment screen promises reminders, so they are automatic. */
const REMINDER_LEADS: Array<{ ms: number; label: string }> = [
  { ms: 24 * 3600_000, label: 'mañana' },
  { ms: 2 * 3600_000, label: 'en 2 horas' },
];

const whenFormat = new Intl.DateTimeFormat('es-CO', {
  timeZone: 'America/Bogota',
  dateStyle: 'full',
  timeStyle: 'short',
});

/** Reminders that are still in the future for an appointment at `scheduledAt` (past ones are skipped). */
export function planReminders(
  scheduledAt: Date,
  now: number = Date.now(),
): Array<{ scheduledAt: Date; label: string }> {
  return REMINDER_LEADS.map((lead) => ({ scheduledAt: new Date(scheduledAt.getTime() - lead.ms), label: lead.label })).filter(
    (r) => r.scheduledAt.getTime() > now,
  );
}

/** Never fails the request that triggered it: the appointment is what matters, the reminders are a convenience. */
async function createRemindersFor(appointment: { id: string; userId: string; title: string; scheduledAt: Date }): Promise<void> {
  try {
    const plan = planReminders(appointment.scheduledAt);
    await remindersRepository.createMany(
      plan.map((p) => ({
        appointmentId: appointment.id,
        userId: appointment.userId,
        type: 'IN_APP' as const,
        title: `Recordatorio de cita ${p.label}`,
        message: `"${appointment.title}" — ${whenFormat.format(appointment.scheduledAt)}`,
        scheduledAt: p.scheduledAt,
      })),
    );
  } catch (err) {
    logger.error({ err, appointmentId: appointment.id }, 'Could not create the reminders of an appointment');
  }
}

async function dropPendingReminders(appointmentId: string): Promise<void> {
  try {
    await remindersRepository.cancelPendingForAppointment(appointmentId);
  } catch (err) {
    logger.error({ err, appointmentId }, 'Could not cancel the pending reminders of an appointment');
  }
}

// ─── Service ──────────────────────────────────────────

async function create(userId: string, dto: CreateAppointmentDto, req?: Request): Promise<AppointmentResponse> {
  const scheduledAt = new Date(dto.scheduledAt);
  if (scheduledAt.getTime() <= Date.now()) {
    throw new BusinessRuleError('La fecha de la cita debe ser en el futuro', 'APPOINTMENT_IN_PAST');
  }

  // Records the appointment points to must be the caller's own (no linking to other people's data)
  if (dto.requestId && !(await appointmentsRepository.requestBelongsToUser(dto.requestId, userId))) {
    throw new NotFoundError('Solicitud no encontrada');
  }
  if (dto.beneficiaryId && !(await appointmentsRepository.beneficiaryBelongsToUser(dto.beneficiaryId, userId))) {
    throw new NotFoundError('Beneficiario no encontrado');
  }
  if (dto.providerId && !(await appointmentsRepository.providerIsActive(dto.providerId))) {
    throw new NotFoundError('Prestador no encontrado');
  }

  const appointment = await appointmentsRepository.create({
    requestId: dto.requestId,
    userId,
    beneficiaryId: dto.beneficiaryId,
    providerId: dto.providerId,
    type: dto.type,
    title: dto.title,
    description: dto.description,
    scheduledAt,
    durationMinutes: dto.durationMinutes ?? 30,
    location: dto.location,
    meetingUrl: dto.meetingUrl,
    notes: dto.notes,
  });

  recordAudit({
    userId,
    action: 'CREATE',
    resourceType: 'Appointment',
    resourceId: appointment.id,
    detail: { type: appointment.type },
    req,
  });

  await createRemindersFor(appointment);

  return toResponse(appointment);
}

async function getById(appointmentId: string, actorId: string, actorRoles: RoleName[]): Promise<AppointmentResponse> {
  const appointment = await appointmentsRepository.findById(appointmentId, scopeFor(actorId, actorRoles));
  if (!appointment) throw new NotFoundError('Cita no encontrada');
  return toResponse(appointment);
}

async function list(actorId: string, actorRoles: RoleName[], query: ListAppointmentsQueryDto) {
  const { page, limit, status, type, from, to, requestId, order } = query;
  const { data, total } = await appointmentsRepository.findMany({
    page,
    limit,
    scope: scopeFor(actorId, actorRoles),
    status,
    type,
    from,
    to,
    requestId,
    order,
  });

  return { items: data.map(toResponse), total, page, limit };
}

async function update(
  appointmentId: string,
  actorId: string,
  actorRoles: RoleName[],
  dto: UpdateAppointmentDto,
  req?: Request,
): Promise<AppointmentResponse> {
  const appointment = await getById(appointmentId, actorId, actorRoles);

  if (appointment.status !== 'SCHEDULED' && appointment.status !== 'CONFIRMED') {
    throw new BusinessRuleError('Solo se pueden modificar citas programadas o confirmadas');
  }

  let scheduledAt: Date | undefined;
  if (dto.scheduledAt) {
    scheduledAt = new Date(dto.scheduledAt);
    if (scheduledAt.getTime() <= Date.now()) {
      throw new BusinessRuleError('La fecha de la cita debe ser en el futuro', 'APPOINTMENT_IN_PAST');
    }
  }

  const updated = await appointmentsRepository.update(appointmentId, {
    type: dto.type,
    title: dto.title,
    description: dto.description,
    scheduledAt,
    durationMinutes: dto.durationMinutes,
    location: dto.location,
    meetingUrl: dto.meetingUrl,
    notes: dto.notes,
    // Moving an appointment means it needs to be confirmed again
    ...(scheduledAt && appointment.status === 'CONFIRMED' ? { status: 'SCHEDULED' as const } : {}),
  });

  if (scheduledAt) {
    // The date moved: the old reminders no longer make sense
    await dropPendingReminders(appointmentId);
    await createRemindersFor({ id: appointmentId, userId: appointment.userId, title: updated.title, scheduledAt });
  }

  recordAudit({ userId: actorId, action: 'UPDATE', resourceType: 'Appointment', resourceId: appointmentId, req });
  return toResponse(updated);
}

async function cancel(
  appointmentId: string,
  actorId: string,
  actorRoles: RoleName[],
  dto: CancelAppointmentDto,
  req?: Request,
): Promise<AppointmentResponse> {
  const appointment = await getById(appointmentId, actorId, actorRoles);

  if (appointment.status === 'CANCELLED' || appointment.status === 'COMPLETED' || appointment.status === 'NO_SHOW') {
    throw new BusinessRuleError('Esta cita ya no se puede cancelar');
  }

  const applied = await appointmentsRepository.changeStatusIfIn(appointmentId, ['SCHEDULED', 'CONFIRMED'], {
    status: 'CANCELLED',
    cancelReason: dto.cancelReason ?? null,
    cancelledAt: new Date(),
  });
  if (!applied) throw new ConflictError('La cita cambió de estado. Actualiza e inténtalo de nuevo.');
  await dropPendingReminders(appointmentId);

  recordAudit({
    userId: actorId,
    action: 'CANCEL',
    resourceType: 'Appointment',
    resourceId: appointmentId,
    detail: { reason: dto.cancelReason },
    req,
  });

  if (appointment.userId !== actorId) {
    notificationsService.send({
      userId: appointment.userId,
      channel: 'IN_APP',
      type: 'APPOINTMENT_CANCELLED',
      title: 'Tu cita fue cancelada',
      body: `La cita "${appointment.title}" fue cancelada por el equipo de CONTIGO 24/7.`,
      refType: 'Appointment',
      refId: appointmentId,
    });
  }

  return getById(appointmentId, actorId, actorRoles);
}

/** Staff confirms that the appointment is arranged with the provider. */
async function confirm(
  appointmentId: string,
  actorId: string,
  actorRoles: RoleName[],
  req?: Request,
): Promise<AppointmentResponse> {
  const appointment = await getById(appointmentId, actorId, actorRoles);

  const applied = await appointmentsRepository.changeStatusIfIn(appointmentId, ['SCHEDULED'], {
    status: 'CONFIRMED',
  });
  if (!applied) {
    throw new BusinessRuleError('Solo se pueden confirmar citas en estado programada');
  }

  recordAudit({
    userId: actorId,
    action: 'STATUS_CHANGE',
    resourceType: 'Appointment',
    resourceId: appointmentId,
    detail: { status: 'CONFIRMED' },
    req,
  });

  if (appointment.userId !== actorId) {
    notificationsService.send({
      userId: appointment.userId,
      channel: 'IN_APP',
      type: 'APPOINTMENT_CONFIRMED',
      title: 'Tu cita fue confirmada',
      body: `La cita "${appointment.title}" quedó confirmada.`,
      refType: 'Appointment',
      refId: appointmentId,
    });
  }

  return getById(appointmentId, actorId, actorRoles);
}

async function complete(
  appointmentId: string,
  actorId: string,
  actorRoles: RoleName[],
  req?: Request,
): Promise<AppointmentResponse> {
  await getById(appointmentId, actorId, actorRoles); // scope check → 404 if out of reach

  const applied = await appointmentsRepository.changeStatusIfIn(appointmentId, ['SCHEDULED', 'CONFIRMED'], {
    status: 'COMPLETED',
    completedAt: new Date(),
  });
  if (!applied) {
    throw new BusinessRuleError('Solo se pueden completar citas programadas o confirmadas');
  }
  await dropPendingReminders(appointmentId);

  recordAudit({
    userId: actorId,
    action: 'STATUS_CHANGE',
    resourceType: 'Appointment',
    resourceId: appointmentId,
    detail: { status: 'COMPLETED' },
    req,
  });

  return getById(appointmentId, actorId, actorRoles);
}

export const appointmentsService = {
  create,
  getById,
  list,
  update,
  cancel,
  confirm,
  complete,
};

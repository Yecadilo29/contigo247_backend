import type { RoleName } from '@prisma/client';
import type { Request } from 'express';
import { advisorRepository } from './advisor.repository.js';
import type { StaffScope } from './advisor.repository.js';
import type {
  CreateSupportCaseDto,
  UpdateSupportCaseDto,
  CloseSupportCaseDto,
  ListSupportCasesQueryDto,
  ListAdvisorRequestsQueryDto,
  AssignRequestDto,
  SupportCaseResponse,
} from './advisor.dto.js';
import {
  NotFoundError,
  AuthorizationError,
  BusinessRuleError,
  ConflictError,
} from '../../common/errors/AppError.js';
import { recordAudit } from '../../middlewares/auditLogger.js';
import { notificationsService } from '../notifications/notifications.service.js';

function scopeFor(actorId: string, roles: RoleName[]): StaffScope {
  return roles.some((r) => r === 'ADMIN' || r === 'SUPER_ADMIN') ? { kind: 'all' } : { kind: 'advisor', advisorId: actorId };
}

// ─── Support cases ────────────────────────────────────

async function createCase(
  advisorId: string,
  roles: RoleName[],
  dto: CreateSupportCaseDto,
  req?: Request,
): Promise<SupportCaseResponse> {
  if (!(await advisorRepository.findActiveUser(dto.userId))) {
    throw new NotFoundError('Usuario no encontrado');
  }

  if (dto.requestId) {
    const ref = await advisorRepository.findRequestRef(dto.requestId);
    // The request must belong to that user and, for advisors, be one they are handling
    const isAdmin = scopeFor(advisorId, roles).kind === 'all';
    if (!ref || ref.userId !== dto.userId || (!isAdmin && ref.assignedToId !== advisorId)) {
      throw new NotFoundError('Solicitud no encontrada');
    }
  }

  const supportCase = await advisorRepository.createCase({
    userId: dto.userId,
    advisorId,
    requestId: dto.requestId,
    type: dto.type,
    subject: dto.subject,
    description: dto.description,
    priority: dto.priority ?? 'MEDIUM',
  });

  recordAudit({
    userId: advisorId,
    action: 'CREATE',
    resourceType: 'SupportCase',
    resourceId: supportCase.id,
    detail: { type: supportCase.type },
    req,
  });

  notificationsService.send({
    userId: dto.userId,
    channel: 'IN_APP',
    type: 'CASE_ASSIGNED',
    title: 'Nuevo caso de soporte abierto',
    body: `Un asesor abrió un caso de soporte: "${dto.subject}"`,
    refType: 'SupportCase',
    refId: supportCase.id,
  });

  return supportCase;
}

async function getCaseById(caseId: string, actorId: string, roles: RoleName[]): Promise<SupportCaseResponse> {
  const supportCase = await advisorRepository.findCaseById(caseId, scopeFor(actorId, roles));
  if (!supportCase) throw new NotFoundError('Caso de soporte no encontrado');
  return supportCase;
}

async function listCases(actorId: string, roles: RoleName[], query: ListSupportCasesQueryDto) {
  const { page, limit, userId, status, type } = query;
  const { data, total } = await advisorRepository.findManyCases({
    page,
    limit,
    scope: scopeFor(actorId, roles),
    userId,
    status,
    type,
  });
  return { items: data, total, page, limit };
}

async function updateCase(
  caseId: string,
  actorId: string,
  roles: RoleName[],
  dto: UpdateSupportCaseDto,
  req?: Request,
): Promise<SupportCaseResponse> {
  const supportCase = await getCaseById(caseId, actorId, roles);
  if (supportCase.status === 'CLOSED') throw new BusinessRuleError('No se puede modificar un caso cerrado');

  const updated = await advisorRepository.updateCase(caseId, {
    type: dto.type,
    subject: dto.subject,
    description: dto.description,
    priority: dto.priority,
    status: dto.status,
    ...(dto.status === 'RESOLVED' ? { resolvedAt: new Date() } : {}),
  });

  recordAudit({
    userId: actorId,
    action: 'UPDATE',
    resourceType: 'SupportCase',
    resourceId: caseId,
    detail: { fields: Object.keys(dto) },
    req,
  });
  return updated;
}

async function closeCase(
  caseId: string,
  actorId: string,
  roles: RoleName[],
  dto: CloseSupportCaseDto,
  req?: Request,
): Promise<SupportCaseResponse> {
  const supportCase = await getCaseById(caseId, actorId, roles);
  if (supportCase.status === 'CLOSED') throw new BusinessRuleError('Este caso ya está cerrado');

  if (!(await advisorRepository.closeCaseIfOpen(caseId, dto.resolution))) {
    throw new ConflictError('El caso ya fue cerrado');
  }

  recordAudit({ userId: actorId, action: 'CLOSE', resourceType: 'SupportCase', resourceId: caseId, req });

  notificationsService.send({
    userId: supportCase.userId,
    channel: 'IN_APP',
    type: 'CASE_UPDATED',
    title: 'Caso de soporte resuelto',
    body: `Tu caso "${supportCase.subject}" fue resuelto.`,
    refType: 'SupportCase',
    refId: caseId,
  });

  return getCaseById(caseId, actorId, roles);
}

// ─── Request queue ────────────────────────────────────

async function listRequests(actorId: string, roles: RoleName[], query: ListAdvisorRequestsQueryDto) {
  const { page, limit, status, priority, categoryId, search, assignedToMe } = query;
  const { data, total } = await advisorRepository.findRequestsForStaff({
    page,
    limit,
    scope: scopeFor(actorId, roles),
    status,
    priority,
    categoryId,
    search,
    assignedToMe,
  });
  return { items: data, total, page, limit };
}

/** Administrators assign (or reassign) a request to a staff member. */
async function assignRequest(
  requestId: string,
  actorId: string,
  roles: RoleName[],
  dto: AssignRequestDto,
  req?: Request,
): Promise<void> {
  if (scopeFor(actorId, roles).kind !== 'all') {
    throw new AuthorizationError('Solo un administrador puede asignar solicitudes a otros asesores');
  }
  if (!(await advisorRepository.isActiveStaff(dto.advisorId))) {
    throw new BusinessRuleError('El usuario indicado no es un asesor activo');
  }
  if (!(await advisorRepository.reassign(requestId, dto.advisorId))) {
    throw new NotFoundError('Solicitud no encontrada o no asignable');
  }

  recordAudit({
    userId: actorId,
    action: 'UPDATE',
    resourceType: 'Request',
    resourceId: requestId,
    detail: { assignedTo: dto.advisorId },
    req,
  });

  if (dto.advisorId !== actorId) {
    notificationsService.send({
      userId: dto.advisorId,
      channel: 'IN_APP',
      type: 'CASE_ASSIGNED',
      title: 'Se te asignó una solicitud',
      body: 'Tienes una nueva solicitud asignada en tu bandeja.',
      refType: 'Request',
      refId: requestId,
    });
  }
}

/** An advisor takes a request nobody has yet. */
async function selfAssign(requestId: string, advisorId: string, req?: Request): Promise<void> {
  if (!(await advisorRepository.claimUnassigned(requestId, advisorId))) {
    throw new ConflictError('La solicitud ya tiene un asesor asignado o no está disponible');
  }
  recordAudit({
    userId: advisorId,
    action: 'UPDATE',
    resourceType: 'Request',
    resourceId: requestId,
    detail: { selfAssigned: true },
    req,
  });
}

export const advisorService = {
  createCase,
  getCaseById,
  listCases,
  updateCase,
  closeCase,
  listRequests,
  assignRequest,
  selfAssign,
};

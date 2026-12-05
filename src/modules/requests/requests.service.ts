import type { RequestStatus, RoleName } from '@prisma/client';
import { requestsRepository } from './requests.repository.js';
import type { CreateRequestDto, UpdateRequestDto, AddCommentDto, ListRequestsQueryDto } from './requests.dto.js';
import type { RequestResponse, CommentResponse, TimelineResponse } from './requests.dto.js';
import {
  NotFoundError,
  AuthorizationError,
  BusinessRuleError,
  ConflictError,
} from '../../common/errors/AppError.js';
import { recordAudit } from '../../middlewares/auditLogger.js';
import { notificationsService } from '../notifications/notifications.service.js';
import { logger } from '../../config/logger.js';
import type { Request } from 'express';

// ─── State Machine ────────────────────────────────────

type Actor = 'OWNER' | RoleName;

interface TransitionRule {
  allowedActors: Actor[];
}

const STAFF: RoleName[] = ['ADVISOR', 'ADMIN', 'SUPER_ADMIN'];

/**
 * Maps fromStatus → { toStatus → who can perform it }.
 * OWNER means the request's userId must match the actor.
 */
const TRANSITIONS: Partial<Record<RequestStatus, Partial<Record<RequestStatus, TransitionRule>>>> = {
  DRAFT: {
    SUBMITTED: { allowedActors: ['OWNER'] },
    CANCELLED: { allowedActors: ['OWNER', 'ADMIN', 'SUPER_ADMIN'] },
  },
  SUBMITTED: {
    IN_REVIEW: { allowedActors: STAFF },
    CANCELLED: { allowedActors: ['OWNER', ...STAFF] },
  },
  IN_REVIEW: {
    IN_PROGRESS: { allowedActors: STAFF },
    CANCELLED: { allowedActors: STAFF },
  },
  IN_PROGRESS: {
    WAITING_USER: { allowedActors: STAFF },
    WAITING_PROVIDER: { allowedActors: STAFF },
    RESOLVED: { allowedActors: STAFF },
    CANCELLED: { allowedActors: STAFF },
  },
  WAITING_USER: {
    IN_PROGRESS: { allowedActors: ['OWNER', ...STAFF] },
    CANCELLED: { allowedActors: ['OWNER', ...STAFF] },
  },
  WAITING_PROVIDER: {
    IN_PROGRESS: { allowedActors: STAFF },
    CANCELLED: { allowedActors: STAFF },
  },
  RESOLVED: {
    CLOSED: { allowedActors: ['OWNER', ...STAFF] },
    IN_PROGRESS: { allowedActors: STAFF },
  },
};

const TERMINAL_STATES: RequestStatus[] = ['CLOSED', 'CANCELLED'];

const STATUS_LABEL: Record<RequestStatus, string> = {
  DRAFT: 'Borrador',
  SUBMITTED: 'Enviada',
  IN_REVIEW: 'En revisión',
  IN_PROGRESS: 'En gestión',
  WAITING_USER: 'Esperando tu respuesta',
  WAITING_PROVIDER: 'Esperando al prestador',
  RESOLVED: 'Resuelta',
  CLOSED: 'Cerrada',
  CANCELLED: 'Cancelada',
};

// ─── Helpers ──────────────────────────────────────────

function isStaff(roles: RoleName[]): boolean {
  return roles.some((r) => STAFF.includes(r));
}

function isAdminOrAbove(roles: RoleName[]): boolean {
  return roles.some((r) => r === 'ADMIN' || r === 'SUPER_ADMIN');
}

/** Read scope for a caller: owners see their own, advisors their queue, admins everything. */
function readScope(actorId: string, roles: RoleName[]): { userId?: string; advisorId?: string } {
  if (isAdminOrAbove(roles)) return {};
  if (roles.includes('ADVISOR')) return { advisorId: actorId };
  return { userId: actorId };
}

/** Advisors only act on requests assigned to them (they take one from the pool first). */
function assertMayActAsStaff(
  request: { assignedToId: string | null },
  actorId: string,
  roles: RoleName[],
): void {
  if (isAdminOrAbove(roles)) return;
  if (request.assignedToId !== actorId) {
    throw new AuthorizationError('Debes tomar la solicitud antes de gestionarla');
  }
}

/**
 * Loads a request for a state-changing action. Owner → fine. Admin → fine. Advisor → it has to be visible
 * to them and assigned to them. Anyone else gets the same 404 as for a request that doesn't exist.
 */
async function loadForAction(requestId: string, actorId: string, roles: RoleName[]) {
  const request = await requestsRepository.findById(requestId, { includeInternal: true });
  if (!request) throw new NotFoundError('Solicitud no encontrada');
  if (request.userId === actorId || isAdminOrAbove(roles)) return request;

  if (!roles.includes('ADVISOR')) throw new NotFoundError('Solicitud no encontrada');
  const visible = request.assignedToId === actorId || (request.assignedToId === null && request.status !== 'DRAFT');
  if (!visible) throw new NotFoundError('Solicitud no encontrada');
  assertMayActAsStaff(request, actorId, roles);
  return request;
}

function mayPerform(rule: TransitionRule, isOwner: boolean, roles: RoleName[]): boolean {
  return rule.allowedActors.some((allowed) =>
    allowed === 'OWNER' ? isOwner : roles.includes(allowed),
  );
}

interface RequestRow {
  id: string;
  userId: string;
  beneficiaryId: string | null;
  categoryId: string;
  title: string;
  description: string;
  status: RequestStatus;
  priority: string;
  assignedToId: string | null;
  resolvedAt: Date | null;
  closedAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  category?: { id: string; name: string } | null;
  assignedTo?: { id: string; firstName: string; lastName: string } | null;
  user?: { id: string; firstName: string; lastName: string } | null;
  _count?: { comments: number; documents: number };
}

function formatResponse(req: RequestRow): RequestResponse {
  return {
    id: req.id,
    userId: req.userId,
    requesterName: req.user ? `${req.user.firstName} ${req.user.lastName}` : null,
    beneficiaryId: req.beneficiaryId,
    categoryId: req.categoryId,
    categoryName: req.category?.name ?? '',
    title: req.title,
    description: req.description,
    status: req.status,
    priority: req.priority,
    assignedToId: req.assignedToId,
    assignedToName: req.assignedTo ? `${req.assignedTo.firstName} ${req.assignedTo.lastName}` : null,
    resolvedAt: req.resolvedAt,
    closedAt: req.closedAt,
    cancelledAt: req.cancelledAt,
    cancelReason: req.cancelReason,
    commentsCount: req._count?.comments ?? 0,
    documentsCount: req._count?.documents ?? 0,
    createdAt: req.createdAt,
    updatedAt: req.updatedAt,
  };
}

interface CommentRow {
  id: string;
  requestId: string;
  authorId: string;
  content: string;
  isInternal: boolean;
  createdAt: Date;
  updatedAt: Date;
  author?: { firstName: string; lastName: string } | null;
}

function formatComment(c: CommentRow): CommentResponse {
  return {
    id: c.id,
    requestId: c.requestId,
    authorId: c.authorId,
    authorName: c.author ? `${c.author.firstName} ${c.author.lastName}` : '',
    content: c.content,
    isInternal: c.isInternal,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

/** A user may only attach their OWN beneficiary to a request. */
async function assertBeneficiaryOwned(beneficiaryId: string | null | undefined, ownerId: string): Promise<void> {
  if (!beneficiaryId) return;
  const owned = await requestsRepository.beneficiaryBelongsToUser(beneficiaryId, ownerId);
  if (!owned) throw new NotFoundError('Beneficiario no encontrado');
}

function notifyOwner(
  request: { id: string; userId: string; title: string },
  actorId: string,
  type: 'REQUEST_STATUS_CHANGE' | 'COMMENT_ADDED',
  title: string,
  body: string,
): void {
  if (request.userId === actorId) return; // never notify people about their own actions
  notificationsService.send({
    userId: request.userId,
    channel: 'IN_APP',
    type,
    title,
    body,
    refType: 'Request',
    refId: request.id,
  });
}

// ─── Service ──────────────────────────────────────────

export const requestsService = {
  async listCategories() {
    return requestsRepository.listActiveCategories();
  },

  async create(userId: string, dto: CreateRequestDto, req?: Request): Promise<RequestResponse> {
    if (!(await requestsRepository.categoryIsActive(dto.categoryId))) {
      throw new BusinessRuleError('La categoría seleccionada no está disponible', 'CATEGORY_UNAVAILABLE');
    }
    await assertBeneficiaryOwned(dto.beneficiaryId, userId);

    const request = await requestsRepository.create({
      userId,
      categoryId: dto.categoryId,
      title: dto.title,
      description: dto.description,
      priority: dto.priority,
      beneficiaryId: dto.beneficiaryId,
    });

    recordAudit({ userId, action: 'CREATE', resourceType: 'Request', resourceId: request.id, req });
    logger.info({ requestId: request.id, userId }, 'Request created');
    return formatResponse(request);
  },

  async getById(requestId: string, actorId: string, actorRoles: RoleName[]): Promise<RequestResponse> {
    const staff = isStaff(actorRoles);
    // The scope is part of the query itself (no IDOR window)
    const request = await requestsRepository.findById(requestId, {
      ...readScope(actorId, actorRoles),
      includeInternal: staff,
    });

    if (!request) throw new NotFoundError('Solicitud no encontrada');
    return formatResponse(request);
  },

  async list(
    actorId: string,
    actorRoles: RoleName[],
    query: ListRequestsQueryDto,
  ): Promise<{ items: RequestResponse[]; total: number; page: number; limit: number }> {
    const staff = isStaff(actorRoles);

    const { items, total } = await requestsRepository.findMany({
      ...readScope(actorId, actorRoles),
      status: query.status,
      priority: query.priority,
      categoryId: query.categoryId,
      search: query.search,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
      includeInternal: staff,
      page: query.page,
      limit: query.limit,
    });

    return { items: items.map(formatResponse), total, page: query.page, limit: query.limit };
  },

  async update(
    requestId: string,
    actorId: string,
    actorRoles: RoleName[],
    dto: UpdateRequestDto,
    req?: Request,
  ): Promise<RequestResponse> {
    const admin = isAdminOrAbove(actorRoles);
    const request = await requestsRepository.findById(requestId, { includeInternal: true });
    // Same answer for "does not exist" and "not yours" so ids cannot be probed
    if (!request || (!admin && request.userId !== actorId)) {
      throw new NotFoundError('Solicitud no encontrada');
    }

    if (TERMINAL_STATES.includes(request.status)) {
      throw new BusinessRuleError('No se puede modificar una solicitud cerrada o cancelada');
    }
    if (!admin && request.status !== 'DRAFT') {
      throw new BusinessRuleError('Solo se pueden editar solicitudes en estado BORRADOR');
    }

    // The beneficiary must belong to the request's owner (not to whoever is editing)
    if (dto.beneficiaryId) await assertBeneficiaryOwned(dto.beneficiaryId, request.userId);

    const updated = await requestsRepository.update(
      requestId,
      {
        title: dto.title,
        description: dto.description,
        priority: dto.priority,
        beneficiaryId: dto.beneficiaryId,
      },
      isStaff(actorRoles),
    );

    recordAudit({ userId: actorId, action: 'UPDATE', resourceType: 'Request', resourceId: requestId, req });
    return formatResponse(updated);
  },

  async submit(requestId: string, actorId: string, req?: Request): Promise<RequestResponse> {
    const request = await requestsRepository.findById(requestId, { userId: actorId });
    if (!request) throw new NotFoundError('Solicitud no encontrada');

    if (request.status !== 'DRAFT') {
      throw new BusinessRuleError('Solo se pueden enviar solicitudes en estado BORRADOR');
    }

    const applied = await requestsRepository.changeStatusIfCurrent(requestId, 'DRAFT', {
      status: 'SUBMITTED',
    });
    if (!applied) throw new ConflictError('La solicitud cambió de estado. Actualiza e inténtalo de nuevo.');

    await requestsRepository.addTimelineEntry({
      requestId,
      actorId,
      fromStatus: 'DRAFT',
      toStatus: 'SUBMITTED',
      note: 'Solicitud enviada',
    });

    recordAudit({
      userId: actorId,
      action: 'SUBMIT',
      resourceType: 'Request',
      resourceId: requestId,
      detail: { from: 'DRAFT', to: 'SUBMITTED' },
      req,
    });

    logger.info({ requestId, actorId }, 'Request submitted');
    return this.getById(requestId, actorId, ['USER']);
  },

  async transition(
    requestId: string,
    actorId: string,
    actorRoles: RoleName[],
    toStatus: RequestStatus,
    note?: string,
    req?: Request,
  ): Promise<RequestResponse> {
    // Cancelling must record who/why, so it has its own path
    if (toStatus === 'CANCELLED') {
      return this.cancel(requestId, actorId, actorRoles, note, req);
    }

    const request = await loadForAction(requestId, actorId, actorRoles);

    const fromStatus: RequestStatus = request.status;

    if (TERMINAL_STATES.includes(fromStatus)) {
      throw new BusinessRuleError('No se puede cambiar el estado de una solicitud cerrada o cancelada');
    }

    const rule = TRANSITIONS[fromStatus]?.[toStatus];
    if (!rule) {
      throw new BusinessRuleError(`Transición inválida: ${fromStatus} → ${toStatus}`);
    }

    if (!mayPerform(rule, request.userId === actorId, actorRoles)) {
      throw new AuthorizationError('No tienes permiso para realizar esta transición');
    }

    const applied = await requestsRepository.changeStatusIfCurrent(requestId, fromStatus, {
      status: toStatus,
      ...(toStatus === 'RESOLVED' ? { resolvedAt: new Date() } : {}),
      ...(toStatus === 'CLOSED' ? { closedAt: new Date() } : {}),
      // Re-opening a resolved request clears the resolution date
      ...(fromStatus === 'RESOLVED' && toStatus === 'IN_PROGRESS' ? { resolvedAt: null } : {}),
    });
    if (!applied) throw new ConflictError('La solicitud cambió de estado. Actualiza e inténtalo de nuevo.');

    await requestsRepository.addTimelineEntry({ requestId, actorId, fromStatus, toStatus, note });

    recordAudit({
      userId: actorId,
      action: 'TRANSITION',
      resourceType: 'Request',
      resourceId: requestId,
      detail: { from: fromStatus, to: toStatus },
      req,
    });

    notifyOwner(
      request,
      actorId,
      'REQUEST_STATUS_CHANGE',
      'Tu solicitud cambió de estado',
      `"${request.title}" ahora está: ${STATUS_LABEL[toStatus]}.`,
    );

    logger.info({ requestId, actorId, fromStatus, toStatus }, 'Request transitioned');
    return this.getById(requestId, actorId, actorRoles);
  },

  async cancel(
    requestId: string,
    actorId: string,
    actorRoles: RoleName[],
    reason?: string,
    req?: Request,
  ): Promise<RequestResponse> {
    const request = await loadForAction(requestId, actorId, actorRoles);

    const fromStatus: RequestStatus = request.status;
    if (TERMINAL_STATES.includes(fromStatus)) {
      throw new BusinessRuleError('La solicitud ya está cerrada o cancelada');
    }

    const rule = TRANSITIONS[fromStatus]?.['CANCELLED'];
    if (!rule) {
      throw new BusinessRuleError(`No se puede cancelar desde el estado ${fromStatus}`);
    }
    if (!mayPerform(rule, request.userId === actorId, actorRoles)) {
      throw new AuthorizationError('No tienes permiso para cancelar esta solicitud en su estado actual');
    }

    const applied = await requestsRepository.changeStatusIfCurrent(requestId, fromStatus, {
      status: 'CANCELLED',
      cancelledAt: new Date(),
      cancelReason: reason ?? null,
    });
    if (!applied) throw new ConflictError('La solicitud cambió de estado. Actualiza e inténtalo de nuevo.');

    await requestsRepository.addTimelineEntry({
      requestId,
      actorId,
      fromStatus,
      toStatus: 'CANCELLED',
      note: reason ?? 'Cancelada',
    });

    recordAudit({
      userId: actorId,
      action: 'CANCEL',
      resourceType: 'Request',
      resourceId: requestId,
      detail: { from: fromStatus, reason },
      req,
    });

    notifyOwner(
      request,
      actorId,
      'REQUEST_STATUS_CHANGE',
      'Tu solicitud fue cancelada',
      `"${request.title}" fue cancelada.`,
    );

    return this.getById(requestId, actorId, actorRoles);
  },

  async addComment(
    requestId: string,
    actorId: string,
    actorRoles: RoleName[],
    dto: AddCommentDto,
    req?: Request,
  ): Promise<CommentResponse> {
    const staff = isStaff(actorRoles);
    const request = await loadForAction(requestId, actorId, actorRoles);

    if (dto.isInternal && !staff) {
      throw new AuthorizationError('Solo los asesores pueden publicar notas internas');
    }
    if (!staff && (TERMINAL_STATES.includes(request.status) || request.status === 'DRAFT')) {
      throw new BusinessRuleError('No se pueden agregar comentarios en el estado actual de la solicitud');
    }

    const comment = await requestsRepository.addComment({
      requestId,
      authorId: actorId,
      content: dto.content,
      isInternal: dto.isInternal,
    });

    recordAudit({
      userId: actorId,
      action: 'CREATE',
      resourceType: 'RequestComment',
      resourceId: comment.id,
      detail: { requestId, isInternal: dto.isInternal },
      req,
    });

    if (!dto.isInternal) {
      notifyOwner(
        request,
        actorId,
        'COMMENT_ADDED',
        'Nuevo comentario en tu solicitud',
        `Tienes un comentario nuevo en "${request.title}".`,
      );
    }

    return formatComment(comment);
  },

  async getComments(requestId: string, actorId: string, actorRoles: RoleName[]): Promise<CommentResponse[]> {
    const staff = isStaff(actorRoles);
    const request = await requestsRepository.findById(requestId, readScope(actorId, actorRoles));
    if (!request) throw new NotFoundError('Solicitud no encontrada');

    const comments = await requestsRepository.findComments(requestId, staff);
    return comments.map(formatComment);
  },

  async getTimeline(requestId: string, actorId: string, actorRoles: RoleName[]): Promise<TimelineResponse[]> {
    const request = await requestsRepository.findById(requestId, readScope(actorId, actorRoles));
    if (!request) throw new NotFoundError('Solicitud no encontrada');

    const timeline = await requestsRepository.findTimeline(requestId);

    return timeline.map((t) => ({
      id: t.id,
      requestId: t.requestId,
      actorId: t.actorId,
      actorName: t.actor ? `${t.actor.firstName} ${t.actor.lastName}` : '',
      fromStatus: t.fromStatus,
      toStatus: t.toStatus,
      note: t.note,
      createdAt: t.createdAt,
    }));
  },
};

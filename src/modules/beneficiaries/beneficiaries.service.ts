import type { HealthRegime } from '@prisma/client';
import type { Request } from 'express';
import { logger } from '../../config/logger.js';
import { NotFoundError, BusinessRuleError, ConflictError } from '../../common/errors/AppError.js';
import { recordAudit } from '../../middlewares/auditLogger.js';
import { beneficiariesRepository } from './beneficiaries.repository.js';
import type { BeneficiaryScope, UpdateBeneficiaryData } from './beneficiaries.repository.js';
import type {
  CreateBeneficiaryDtoType,
  UpdateBeneficiaryDtoType,
  ListBeneficiariesQueryDtoType,
  BeneficiaryResponse,
} from './beneficiaries.dto.js';

const MAX_BENEFICIARIES_PER_USER = 10;

function scopeFor(actorId: string, roles: string[]): BeneficiaryScope {
  if (roles.includes('ADMIN') || roles.includes('SUPER_ADMIN')) return { kind: 'all' };
  if (roles.includes('ADVISOR')) return { kind: 'advisor', advisorId: actorId };
  return { kind: 'owner', userId: actorId };
}

// ─── Mapper ───────────────────────────────────────────

function toResponse(b: {
  id: string;
  userId: string;
  firstName: string;
  lastName: string;
  documentType: string;
  documentNumber: string;
  birthDate: Date;
  relationship: string;
  healthRegime: string;
  epsName: string;
  epsCode: string | null;
  affiliationNum: string | null;
  phone: string | null;
  email: string | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}): BeneficiaryResponse {
  return {
    id: b.id,
    userId: b.userId,
    firstName: b.firstName,
    lastName: b.lastName,
    documentType: b.documentType,
    documentNumber: b.documentNumber,
    birthDate: b.birthDate.toISOString().split('T')[0] ?? b.birthDate.toISOString(),
    relationship: b.relationship,
    healthRegime: b.healthRegime,
    epsName: b.epsName,
    epsCode: b.epsCode,
    affiliationNum: b.affiliationNum,
    phone: b.phone,
    email: b.email,
    notes: b.notes,
    createdAt: b.createdAt.toISOString(),
    updatedAt: b.updatedAt.toISOString(),
  };
}

// ─── Service ─────────────────────────────────────────

export const beneficiariesService = {
  async create(
    userId: string,
    dto: CreateBeneficiaryDtoType,
    req?: Request,
  ): Promise<BeneficiaryResponse> {
    // Enforce limit per user
    const count = await beneficiariesRepository.countByUser(userId);
    if (count >= MAX_BENEFICIARIES_PER_USER) {
      throw new BusinessRuleError(
        `Puedes registrar máximo ${MAX_BENEFICIARIES_PER_USER} beneficiarios`,
        'BENEFICIARY_LIMIT_EXCEEDED',
      );
    }

    if (await beneficiariesRepository.existsByDocument(userId, dto.documentType, dto.documentNumber)) {
      throw new ConflictError('Ya registraste un beneficiario con ese documento');
    }

    const beneficiary = await beneficiariesRepository.create({
      userId,
      firstName: dto.firstName,
      lastName: dto.lastName,
      documentType: dto.documentType,
      documentNumber: dto.documentNumber,
      birthDate: new Date(dto.birthDate),
      relationship: dto.relationship,
      healthRegime: dto.healthRegime as HealthRegime,
      epsName: dto.epsName,
      epsCode: dto.epsCode,
      affiliationNum: dto.affiliationNum,
      phone: dto.phone,
      email: dto.email,
      notes: dto.notes,
    });

    recordAudit({
      userId,
      action: 'CREATE',
      resourceType: 'BENEFICIARY',
      resourceId: beneficiary.id,
      req,
    });

    logger.info({ userId, beneficiaryId: beneficiary.id }, 'Beneficiary created');
    return toResponse(beneficiary);
  },

  async list(
    userId: string,
    query: ListBeneficiariesQueryDtoType,
  ): Promise<{ items: BeneficiaryResponse[]; total: number; page: number; limit: number }> {
    const { items, total } = await beneficiariesRepository.findManyByUser(userId, {
      page: query.page,
      limit: query.limit,
      search: query.search,
    });

    return { items: items.map(toResponse), total, page: query.page, limit: query.limit };
  },

  async getById(id: string, requesterId: string, requesterRoles: string[], req?: Request): Promise<BeneficiaryResponse> {
    const scope = scopeFor(requesterId, requesterRoles);
    const beneficiary = await beneficiariesRepository.findById(id, scope);
    if (!beneficiary) throw new NotFoundError('Beneficiario');

    // Health data: staff reading someone else's record leaves a trace
    if (beneficiary.userId !== requesterId) {
      recordAudit({ userId: requesterId, action: 'READ', resourceType: 'BENEFICIARY', resourceId: id, req });
    }
    return toResponse(beneficiary);
  },

  async update(
    id: string,
    userId: string,
    dto: UpdateBeneficiaryDtoType,
    req?: Request,
  ): Promise<BeneficiaryResponse> {
    // Only the owner edits (staff can read, not rewrite someone's affiliation data)
    const beneficiary = await beneficiariesRepository.findById(id, { kind: 'owner', userId });
    if (!beneficiary) throw new NotFoundError('Beneficiario');

    const updateData: UpdateBeneficiaryData = {
      ...dto,
      birthDate: dto.birthDate !== undefined ? new Date(dto.birthDate) : undefined,
    };

    const updated = await beneficiariesRepository.update(id, updateData);

    recordAudit({
      userId,
      action: 'UPDATE',
      resourceType: 'BENEFICIARY',
      resourceId: id,
      detail: { fields: Object.keys(dto) },
      req,
    });

    return toResponse(updated);
  },

  async delete(
    id: string,
    userId: string,
    userRoles: string[],
    req?: Request,
  ): Promise<void> {
    const isAdmin = userRoles.includes('ADMIN') || userRoles.includes('SUPER_ADMIN');

    // Owner or administrator (advisors can only read)
    const beneficiary = await beneficiariesRepository.findById(
      id,
      isAdmin ? { kind: 'all' } : { kind: 'owner', userId },
    );
    if (!beneficiary) throw new NotFoundError('Beneficiario');

    if (await beneficiariesRepository.hasOpenRequests(id)) {
      throw new BusinessRuleError(
        'Este beneficiario tiene solicitudes en curso. Espera a que se resuelvan o cancélalas primero.',
        'BENEFICIARY_HAS_OPEN_REQUESTS',
      );
    }

    await beneficiariesRepository.softDelete(id);

    recordAudit({
      userId,
      action: 'DELETE',
      resourceType: 'BENEFICIARY',
      resourceId: id,
      req,
    });

    logger.info({ userId, beneficiaryId: id }, 'Beneficiary deleted');
  },
};

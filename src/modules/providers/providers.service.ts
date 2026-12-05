import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import { providersRepository } from './providers.repository.js';
import type { CreateProviderDto, UpdateProviderDto, ListProvidersQueryDto } from './providers.dto.js';
import { BusinessRuleError } from '../../common/errors/AppError.js';
import { recordAudit } from '../../middlewares/auditLogger.js';

async function list(query: ListProvidersQueryDto, includeInactive = false) {
  return providersRepository.findMany({ ...query, includeInactive });
}

async function create(actorId: string, dto: CreateProviderDto, req?: Request) {
  const data: Prisma.HealthProviderCreateInput = {
    name: dto.name,
    type: dto.type,
    specialty: dto.specialty ?? null,
    city: dto.city ?? null,
    address: dto.address ?? null,
    phone: dto.phone ?? null,
    email: dto.email ?? null,
    isActive: dto.isActive,
  };
  const provider = await providersRepository.create(data);
  recordAudit({
    userId: actorId,
    action: 'CREATE',
    resourceType: 'HealthProvider',
    resourceId: provider.id,
    detail: { name: provider.name },
    req,
  });
  return provider;
}

async function update(actorId: string, id: string, dto: UpdateProviderDto, req?: Request) {
  const provider = await providersRepository.update(id, dto as Prisma.HealthProviderUpdateInput);
  recordAudit({
    userId: actorId,
    action: 'UPDATE',
    resourceType: 'HealthProvider',
    resourceId: id,
    detail: { fields: Object.keys(dto) },
    req,
  });
  return provider;
}

async function remove(actorId: string, id: string, req?: Request) {
  const used = await providersRepository.countAppointments(id);
  if (used > 0) {
    throw new BusinessRuleError(
      `No se puede eliminar el prestador porque tiene ${used} cita(s) asociada(s). Desactívalo en su lugar.`,
    );
  }
  await providersRepository.remove(id);
  recordAudit({ userId: actorId, action: 'DELETE', resourceType: 'HealthProvider', resourceId: id, req });
}

export const providersService = { list, create, update, remove };

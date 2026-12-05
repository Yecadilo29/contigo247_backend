import type { Prisma } from '@prisma/client';
import { prisma } from '../../config/database.js';

const providerSelect = {
  id: true,
  name: true,
  type: true,
  specialty: true,
  city: true,
  address: true,
  phone: true,
  email: true,
  isActive: true,
} satisfies Prisma.HealthProviderSelect;

export interface FindProvidersParams {
  search?: string | undefined;
  city?: string | undefined;
  type?: string | undefined;
  specialty?: string | undefined;
  limit: number;
  /** Staff screens also list the deactivated ones. */
  includeInactive?: boolean;
}

async function findMany(params: FindProvidersParams) {
  const { search, city, type, specialty, limit, includeInactive } = params;
  const where: Prisma.HealthProviderWhereInput = {
    ...(includeInactive ? {} : { isActive: true }),
    ...(city ? { city: { equals: city, mode: 'insensitive' } } : {}),
    ...(type ? { type: { equals: type, mode: 'insensitive' } } : {}),
    ...(specialty ? { specialty: { contains: specialty, mode: 'insensitive' } } : {}),
    ...(search
      ? {
          OR: [
            { name: { contains: search, mode: 'insensitive' } },
            { city: { contains: search, mode: 'insensitive' } },
            { specialty: { contains: search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
  return prisma.healthProvider.findMany({
    where,
    select: providerSelect,
    orderBy: [{ city: 'asc' }, { name: 'asc' }],
    take: limit,
  });
}

async function create(data: Prisma.HealthProviderCreateInput) {
  return prisma.healthProvider.create({ data, select: providerSelect });
}

async function update(id: string, data: Prisma.HealthProviderUpdateInput) {
  return prisma.healthProvider.update({ where: { id }, data, select: providerSelect });
}

async function countAppointments(id: string): Promise<number> {
  return prisma.appointment.count({ where: { providerId: id, deletedAt: null } });
}

async function remove(id: string): Promise<void> {
  await prisma.healthProvider.delete({ where: { id } });
}

export const providersRepository = { findMany, create, update, countAppointments, remove };

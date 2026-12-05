import type { Beneficiary, HealthRegime, Prisma } from '@prisma/client';
import { prisma } from '../../config/database.js';
import type { PageQuery } from '../../common/types/index.js';

export type CreateBeneficiaryData = {
  userId: string;
  firstName: string;
  lastName: string;
  documentType: string;
  documentNumber: string;
  birthDate: Date;
  relationship: string;
  healthRegime: HealthRegime;
  epsName: string;
  epsCode?: string;
  affiliationNum?: string;
  phone?: string;
  email?: string;
  notes?: string;
};

export type UpdateBeneficiaryData = Partial<
  Omit<CreateBeneficiaryData, 'userId' | 'documentType' | 'documentNumber' | 'epsCode' | 'affiliationNum' | 'phone' | 'email' | 'notes'>
> & {
  epsCode?: string | null;
  affiliationNum?: string | null;
  phone?: string | null;
  email?: string | null;
  notes?: string | null;
};

/** owner: own records · advisor: those tied to requests assigned to them · all: administrators */
export type BeneficiaryScope =
  | { kind: 'owner'; userId: string }
  | { kind: 'advisor'; advisorId: string }
  | { kind: 'all' };

function scopeFilter(scope: BeneficiaryScope): Prisma.BeneficiaryWhereInput {
  switch (scope.kind) {
    case 'owner':
      return { userId: scope.userId };
    case 'advisor':
      return { requests: { some: { assignedToId: scope.advisorId, deletedAt: null } } };
    case 'all':
      return {};
  }
}

export const beneficiariesRepository = {
  async create(data: CreateBeneficiaryData): Promise<Beneficiary> {
    return prisma.beneficiary.create({ data });
  },

  async findById(id: string, scope: BeneficiaryScope): Promise<Beneficiary | null> {
    return prisma.beneficiary.findFirst({ where: { id, deletedAt: null, ...scopeFilter(scope) } });
  },

  async findManyByUser(userId: string, params: PageQuery & { search?: string }) {
    const { page = 1, limit = 20, search } = params;

    const where: Prisma.BeneficiaryWhereInput = {
      userId,
      deletedAt: null,
      ...(search
        ? {
            OR: [
              { firstName: { contains: search, mode: 'insensitive' } },
              { lastName: { contains: search, mode: 'insensitive' } },
              { documentNumber: { contains: search, mode: 'insensitive' } },
              { epsName: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [items, total] = await prisma.$transaction([
      prisma.beneficiary.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.beneficiary.count({ where }),
    ]);

    return { items, total };
  },

  async update(id: string, data: UpdateBeneficiaryData): Promise<Beneficiary> {
    return prisma.beneficiary.update({ where: { id }, data });
  },

  async softDelete(id: string): Promise<void> {
    await prisma.beneficiary.update({ where: { id }, data: { deletedAt: new Date() } });
  },

  async countByUser(userId: string): Promise<number> {
    return prisma.beneficiary.count({ where: { userId, deletedAt: null } });
  },

  async existsByDocument(userId: string, documentType: string, documentNumber: string): Promise<boolean> {
    return (
      (await prisma.beneficiary.count({ where: { userId, documentType, documentNumber, deletedAt: null } })) > 0
    );
  },

  /** Beneficiaries with a request still in progress can't be removed silently. */
  async hasOpenRequests(id: string): Promise<boolean> {
    return (
      (await prisma.request.count({
        where: { beneficiaryId: id, deletedAt: null, status: { notIn: ['RESOLVED', 'CLOSED', 'CANCELLED'] } },
      })) > 0
    );
  },
};

import type { Request } from 'express';
import { adminRepository } from './admin.repository.js';
import type { StatsRangeQueryDto, AuditLogQueryDto, CreateCategoryDto, UpdateCategoryDto } from './admin.dto.js';
import { BusinessRuleError } from '../../common/errors/AppError.js';
import { recordAudit } from '../../middlewares/auditLogger.js';

// Every request to /admin is already logged by `auditAdminAccess`; here only data changes are audited.

async function getDashboardStats(query: StatsRangeQueryDto) {
  return adminRepository.getDashboardStats(
    query.from ? new Date(query.from) : undefined,
    query.to ? new Date(query.to) : undefined,
  );
}

async function getAuditLogs(query: AuditLogQueryDto) {
  const { page, limit, ...filters } = query;
  const { data, total } = await adminRepository.findAuditLogs({ page, limit, ...filters });
  return { items: data, total, page, limit };
}

async function listCategories() {
  return adminRepository.findAllCategories();
}

async function createCategory(actorId: string, dto: CreateCategoryDto, req?: Request) {
  const category = await adminRepository.createCategory({
    name: dto.name,
    description: dto.description,
    isActive: dto.isActive ?? true,
    sortOrder: dto.sortOrder,
  });

  recordAudit({
    userId: actorId,
    action: 'CREATE',
    resourceType: 'RequestCategory',
    resourceId: category.id,
    detail: { name: category.name },
    req,
  });
  return category;
}

async function updateCategory(actorId: string, categoryId: string, dto: UpdateCategoryDto, req?: Request) {
  const category = await adminRepository.updateCategory(categoryId, dto);
  recordAudit({
    userId: actorId,
    action: 'UPDATE',
    resourceType: 'RequestCategory',
    resourceId: categoryId,
    detail: { fields: Object.keys(dto) },
    req,
  });
  return category;
}

async function deleteCategory(actorId: string, categoryId: string, req?: Request) {
  const inUse = await adminRepository.countRequestsInCategory(categoryId);
  if (inUse > 0) {
    throw new BusinessRuleError(
      `No se puede eliminar la categoría porque tiene ${inUse} solicitud(es). Desactívala en su lugar.`,
    );
  }
  await adminRepository.deleteCategory(categoryId);
  recordAudit({ userId: actorId, action: 'DELETE', resourceType: 'RequestCategory', resourceId: categoryId, req });
}

export const adminService = {
  getDashboardStats,
  getAuditLogs,
  listCategories,
  createCategory,
  updateCategory,
  deleteCategory,
};

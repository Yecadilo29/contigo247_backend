import type { Response, NextFunction } from 'express';
import type { AuthenticatedRequest } from '../../common/types/index.js';
import { ok, okPage } from '../../common/types/index.js';
import { adminService } from './admin.service.js';
import { StatsRangeQueryDto, AuditLogQueryDto, CreateCategoryDto, UpdateCategoryDto } from './admin.dto.js';

type Handler = (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>;

export const adminController: Record<
  'getDashboardStats' | 'getAuditLogs' | 'listCategories' | 'createCategory' | 'updateCategory' | 'deleteCategory',
  Handler
> = {
  async getDashboardStats(req, res, next) {
    try {
      res.json(ok(await adminService.getDashboardStats(StatsRangeQueryDto.parse(req.query))));
    } catch (err) {
      next(err);
    }
  },

  async getAuditLogs(req, res, next) {
    try {
      const r = await adminService.getAuditLogs(AuditLogQueryDto.parse(req.query));
      res.json(okPage(r.items, r.total, r.page, r.limit));
    } catch (err) {
      next(err);
    }
  },

  async listCategories(_req, res, next) {
    try {
      res.json(ok(await adminService.listCategories()));
    } catch (err) {
      next(err);
    }
  },

  async createCategory(req, res, next) {
    try {
      const dto = CreateCategoryDto.parse(req.body);
      res.status(201).json(ok(await adminService.createCategory(req.user.id, dto, req)));
    } catch (err) {
      next(err);
    }
  },

  async updateCategory(req, res, next) {
    try {
      const dto = UpdateCategoryDto.parse(req.body);
      res.json(ok(await adminService.updateCategory(req.user.id, req.params['id'] as string, dto, req)));
    } catch (err) {
      next(err);
    }
  },

  async deleteCategory(req, res, next) {
    try {
      await adminService.deleteCategory(req.user.id, req.params['id'] as string, req);
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  },
};

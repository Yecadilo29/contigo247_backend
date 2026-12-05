import type { Response, NextFunction } from 'express';
import { beneficiariesService } from './beneficiaries.service.js';
import {
  CreateBeneficiaryDto,
  UpdateBeneficiaryDto,
  ListBeneficiariesQueryDto,
} from './beneficiaries.dto.js';
import { ok, okPage } from '../../common/types/index.js';
import type { AuthenticatedRequest } from '../../common/types/index.js';

export const beneficiariesController = {
  /**
   * POST /beneficiaries
   * Create a new beneficiary for the authenticated user.
   */
  async create(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const dto = CreateBeneficiaryDto.parse(req.body);
      const beneficiary = await beneficiariesService.create(req.user.id, dto, req);
      res.status(201).json(ok(beneficiary));
    } catch (err) {
      next(err);
    }
  },

  /**
   * GET /beneficiaries
   * List beneficiaries belonging to the authenticated user.
   */
  async list(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const query = ListBeneficiariesQueryDto.parse(req.query);
      const r = await beneficiariesService.list(req.user.id, query);
      res.status(200).json(okPage(r.items, r.total, r.page, r.limit));
    } catch (err) {
      next(err);
    }
  },

  /**
   * GET /beneficiaries/:id
   * Get a single beneficiary. Users can only see their own; advisors/admins can see all.
   */
  async getById(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const { id } = req.params as { id: string };
      const beneficiary = await beneficiariesService.getById(
        id,
        req.user.id,
        req.user.roles,
        req,
      );
      res.status(200).json(ok(beneficiary));
    } catch (err) {
      next(err);
    }
  },

  /**
   * PATCH /beneficiaries/:id
   * Update a beneficiary (owner only).
   */
  async update(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const { id } = req.params as { id: string };
      const dto = UpdateBeneficiaryDto.parse(req.body);
      const beneficiary = await beneficiariesService.update(id, req.user.id, dto, req);
      res.status(200).json(ok(beneficiary));
    } catch (err) {
      next(err);
    }
  },

  /**
   * DELETE /beneficiaries/:id
   * Soft-delete a beneficiary (owner or admin).
   */
  async delete(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const { id } = req.params as { id: string };
      await beneficiariesService.delete(id, req.user.id, req.user.roles, req);
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  },
};

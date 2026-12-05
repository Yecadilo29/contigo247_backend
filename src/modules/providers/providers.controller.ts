import type { Response, NextFunction } from 'express';
import type { AuthenticatedRequest } from '../../common/types/index.js';
import { ok } from '../../common/types/index.js';
import { providersService } from './providers.service.js';
import { CreateProviderDto, ListProvidersQueryDto, UpdateProviderDto } from './providers.dto.js';

type Handler = (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>;

export const providersController: Record<'list' | 'create' | 'update' | 'remove', Handler> = {
  async list(req, res, next) {
    try {
      const query = ListProvidersQueryDto.parse(req.query);
      const staff = req.user.roles.some((r) => r === 'ADMIN' || r === 'SUPER_ADMIN');
      // Only administrators may ask for the deactivated ones (`?includeInactive=true`)
      const includeInactive = staff && req.query['includeInactive'] === 'true';
      res.json(ok(await providersService.list(query, includeInactive)));
    } catch (err) {
      next(err);
    }
  },

  async create(req, res, next) {
    try {
      const dto = CreateProviderDto.parse(req.body);
      res.status(201).json(ok(await providersService.create(req.user.id, dto, req)));
    } catch (err) {
      next(err);
    }
  },

  async update(req, res, next) {
    try {
      const dto = UpdateProviderDto.parse(req.body);
      res.json(ok(await providersService.update(req.user.id, req.params['id'] as string, dto, req)));
    } catch (err) {
      next(err);
    }
  },

  async remove(req, res, next) {
    try {
      await providersService.remove(req.user.id, req.params['id'] as string, req);
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  },
};

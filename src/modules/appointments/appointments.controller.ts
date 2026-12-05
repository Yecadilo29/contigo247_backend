import type { Response, NextFunction } from 'express';
import type { AuthenticatedRequest } from '../../common/types/index.js';
import { ok, okPage } from '../../common/types/index.js';
import { appointmentsService } from './appointments.service.js';
import {
  CreateAppointmentDto,
  UpdateAppointmentDto,
  CancelAppointmentDto,
  ListAppointmentsQueryDto,
} from './appointments.dto.js';

type Handler = (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>;

const id = (req: AuthenticatedRequest): string => req.params['id'] as string;

export const appointmentsController: Record<
  'create' | 'list' | 'getById' | 'update' | 'cancel' | 'confirm' | 'complete',
  Handler
> = {
  async create(req, res, next) {
    try {
      const dto = CreateAppointmentDto.parse(req.body);
      res.status(201).json(ok(await appointmentsService.create(req.user.id, dto, req)));
    } catch (err) {
      next(err);
    }
  },

  async list(req, res, next) {
    try {
      const query = ListAppointmentsQueryDto.parse(req.query);
      const result = await appointmentsService.list(req.user.id, req.user.roles, query);
      res.json(okPage(result.items, result.total, result.page, result.limit));
    } catch (err) {
      next(err);
    }
  },

  async getById(req, res, next) {
    try {
      res.json(ok(await appointmentsService.getById(id(req), req.user.id, req.user.roles)));
    } catch (err) {
      next(err);
    }
  },

  async update(req, res, next) {
    try {
      const dto = UpdateAppointmentDto.parse(req.body);
      res.json(ok(await appointmentsService.update(id(req), req.user.id, req.user.roles, dto, req)));
    } catch (err) {
      next(err);
    }
  },

  async cancel(req, res, next) {
    try {
      const dto = CancelAppointmentDto.parse(req.body ?? {});
      res.json(ok(await appointmentsService.cancel(id(req), req.user.id, req.user.roles, dto, req)));
    } catch (err) {
      next(err);
    }
  },

  async confirm(req, res, next) {
    try {
      res.json(ok(await appointmentsService.confirm(id(req), req.user.id, req.user.roles, req)));
    } catch (err) {
      next(err);
    }
  },

  async complete(req, res, next) {
    try {
      res.json(ok(await appointmentsService.complete(id(req), req.user.id, req.user.roles, req)));
    } catch (err) {
      next(err);
    }
  },
};

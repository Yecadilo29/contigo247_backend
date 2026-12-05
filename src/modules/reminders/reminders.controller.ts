import type { Response, NextFunction } from 'express';
import type { AuthenticatedRequest } from '../../common/types/index.js';
import { ok, okPage } from '../../common/types/index.js';
import { remindersService } from './reminders.service.js';
import { CreateReminderDto, UpdateReminderDto, ListRemindersQueryDto } from './reminders.dto.js';

type Handler = (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>;
const id = (req: AuthenticatedRequest): string => req.params['id'] as string;

export const remindersController: Record<'create' | 'list' | 'getById' | 'update' | 'cancel', Handler> = {
  async create(req, res, next) {
    try {
      const dto = CreateReminderDto.parse(req.body);
      res.status(201).json(ok(await remindersService.create(req.user.id, dto)));
    } catch (err) {
      next(err);
    }
  },

  async list(req, res, next) {
    try {
      const query = ListRemindersQueryDto.parse(req.query);
      const r = await remindersService.list(req.user.id, query);
      res.json(okPage(r.items, r.total, r.page, r.limit));
    } catch (err) {
      next(err);
    }
  },

  async getById(req, res, next) {
    try {
      res.json(ok(await remindersService.getById(id(req), req.user.id)));
    } catch (err) {
      next(err);
    }
  },

  async update(req, res, next) {
    try {
      const dto = UpdateReminderDto.parse(req.body);
      res.json(ok(await remindersService.update(id(req), req.user.id, dto)));
    } catch (err) {
      next(err);
    }
  },

  async cancel(req, res, next) {
    try {
      await remindersService.cancel(id(req), req.user.id);
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  },
};

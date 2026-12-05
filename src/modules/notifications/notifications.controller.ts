import type { Response, NextFunction } from 'express';
import type { AuthenticatedRequest } from '../../common/types/index.js';
import { ok, buildPaginationMeta } from '../../common/types/index.js';
import { notificationsService } from './notifications.service.js';
import { ListNotificationsQueryDto, MarkReadDto } from './notifications.dto.js';

type Handler = (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>;

export const notificationsController: Record<
  'list' | 'getById' | 'markRead' | 'markAllRead' | 'unreadCount',
  Handler
> = {
  async list(req, res, next) {
    try {
      const query = ListNotificationsQueryDto.parse(req.query);
      const result = await notificationsService.listForUser(req.user.id, query);
      res.json({
        ...ok(result.items, buildPaginationMeta(result.page, result.limit, result.total)),
        unreadCount: result.unreadCount,
      });
    } catch (err) {
      next(err);
    }
  },

  async getById(req, res, next) {
    try {
      res.json(ok(await notificationsService.getById(req.params['id'] as string, req.user.id)));
    } catch (err) {
      next(err);
    }
  },

  async markRead(req, res, next) {
    try {
      const dto = MarkReadDto.parse(req.body);
      res.json(ok(await notificationsService.markRead(req.user.id, dto)));
    } catch (err) {
      next(err);
    }
  },

  async markAllRead(req, res, next) {
    try {
      res.json(ok(await notificationsService.markAllRead(req.user.id)));
    } catch (err) {
      next(err);
    }
  },

  async unreadCount(req, res, next) {
    try {
      res.json(ok(await notificationsService.getUnreadCount(req.user.id)));
    } catch (err) {
      next(err);
    }
  },
};

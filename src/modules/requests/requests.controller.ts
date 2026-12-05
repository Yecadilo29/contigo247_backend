import type { Response, NextFunction } from 'express';
import type { AuthenticatedRequest } from '../../common/types/index.js';
import { requestsService } from './requests.service.js';
import {
  CreateRequestDto,
  UpdateRequestDto,
  TransitionRequestDto,
  TransitionTargetParam,
  CancelRequestDto,
  AddCommentDto,
  ListRequestsQueryDto,
} from './requests.dto.js';
import { ok, okPage } from '../../common/types/index.js';

type Handler = (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>;

const id = (req: AuthenticatedRequest): string => req.params['id'] as string;

export const requestsController: Record<
  | 'create'
  | 'categories'
  | 'list'
  | 'getById'
  | 'update'
  | 'submit'
  | 'transition'
  | 'cancel'
  | 'addComment'
  | 'getComments'
  | 'getTimeline',
  Handler
> = {
  async categories(_req, res, next) {
    try {
      res.json(ok(await requestsService.listCategories()));
    } catch (err) {
      next(err);
    }
  },

  async create(req, res, next) {
    try {
      const dto = CreateRequestDto.parse(req.body);
      res.status(201).json(ok(await requestsService.create(req.user.id, dto, req)));
    } catch (err) {
      next(err);
    }
  },

  async list(req, res, next) {
    try {
      const query = ListRequestsQueryDto.parse(req.query);
      const result = await requestsService.list(req.user.id, req.user.roles, query);
      res.json(okPage(result.items, result.total, result.page, result.limit));
    } catch (err) {
      next(err);
    }
  },

  async getById(req, res, next) {
    try {
      res.json(ok(await requestsService.getById(id(req), req.user.id, req.user.roles)));
    } catch (err) {
      next(err);
    }
  },

  async update(req, res, next) {
    try {
      const dto = UpdateRequestDto.parse(req.body);
      res.json(ok(await requestsService.update(id(req), req.user.id, req.user.roles, dto, req)));
    } catch (err) {
      next(err);
    }
  },

  async submit(req, res, next) {
    try {
      res.json(ok(await requestsService.submit(id(req), req.user.id, req)));
    } catch (err) {
      next(err);
    }
  },

  async transition(req, res, next) {
    try {
      const toStatus = TransitionTargetParam.parse(req.params['toStatus']);
      const dto = TransitionRequestDto.parse(req.body ?? {});
      res.json(
        ok(await requestsService.transition(id(req), req.user.id, req.user.roles, toStatus, dto.note, req)),
      );
    } catch (err) {
      next(err);
    }
  },

  async cancel(req, res, next) {
    try {
      const dto = CancelRequestDto.parse(req.body ?? {});
      res.json(ok(await requestsService.cancel(id(req), req.user.id, req.user.roles, dto.reason, req)));
    } catch (err) {
      next(err);
    }
  },

  async addComment(req, res, next) {
    try {
      const dto = AddCommentDto.parse(req.body);
      res.status(201).json(ok(await requestsService.addComment(id(req), req.user.id, req.user.roles, dto, req)));
    } catch (err) {
      next(err);
    }
  },

  async getComments(req, res, next) {
    try {
      res.json(ok(await requestsService.getComments(id(req), req.user.id, req.user.roles)));
    } catch (err) {
      next(err);
    }
  },

  async getTimeline(req, res, next) {
    try {
      res.json(ok(await requestsService.getTimeline(id(req), req.user.id, req.user.roles)));
    } catch (err) {
      next(err);
    }
  },
};

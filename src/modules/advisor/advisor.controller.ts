import type { Response, NextFunction } from 'express';
import type { AuthenticatedRequest } from '../../common/types/index.js';
import { ok, okPage } from '../../common/types/index.js';
import { advisorService } from './advisor.service.js';
import {
  CreateSupportCaseDto,
  UpdateSupportCaseDto,
  CloseSupportCaseDto,
  ListSupportCasesQueryDto,
  ListAdvisorRequestsQueryDto,
  AssignRequestDto,
} from './advisor.dto.js';

type Handler = (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>;
const id = (req: AuthenticatedRequest): string => req.params['id'] as string;

export const advisorController: Record<
  | 'createCase'
  | 'listCases'
  | 'getCaseById'
  | 'updateCase'
  | 'closeCase'
  | 'listRequests'
  | 'assignRequest'
  | 'selfAssign',
  Handler
> = {
  async createCase(req, res, next) {
    try {
      const dto = CreateSupportCaseDto.parse(req.body);
      res.status(201).json(ok(await advisorService.createCase(req.user.id, req.user.roles, dto, req)));
    } catch (err) {
      next(err);
    }
  },

  async listCases(req, res, next) {
    try {
      const query = ListSupportCasesQueryDto.parse(req.query);
      const r = await advisorService.listCases(req.user.id, req.user.roles, query);
      res.json(okPage(r.items, r.total, r.page, r.limit));
    } catch (err) {
      next(err);
    }
  },

  async getCaseById(req, res, next) {
    try {
      res.json(ok(await advisorService.getCaseById(id(req), req.user.id, req.user.roles)));
    } catch (err) {
      next(err);
    }
  },

  async updateCase(req, res, next) {
    try {
      const dto = UpdateSupportCaseDto.parse(req.body);
      res.json(ok(await advisorService.updateCase(id(req), req.user.id, req.user.roles, dto, req)));
    } catch (err) {
      next(err);
    }
  },

  async closeCase(req, res, next) {
    try {
      const dto = CloseSupportCaseDto.parse(req.body);
      res.json(ok(await advisorService.closeCase(id(req), req.user.id, req.user.roles, dto, req)));
    } catch (err) {
      next(err);
    }
  },

  async listRequests(req, res, next) {
    try {
      const query = ListAdvisorRequestsQueryDto.parse(req.query);
      const r = await advisorService.listRequests(req.user.id, req.user.roles, query);
      res.json(okPage(r.items, r.total, r.page, r.limit));
    } catch (err) {
      next(err);
    }
  },

  async assignRequest(req, res, next) {
    try {
      const dto = AssignRequestDto.parse(req.body);
      await advisorService.assignRequest(id(req), req.user.id, req.user.roles, dto, req);
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  },

  async selfAssign(req, res, next) {
    try {
      await advisorService.selfAssign(id(req), req.user.id, req);
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  },
};

import type { Response, NextFunction } from 'express';
import type { AuthenticatedRequest } from '../../common/types/index.js';
import { documentsService } from './documents.service.js';
import { InitiateUploadDto, ListDocumentsQueryDto } from './documents.dto.js';
import { ok, okPage } from '../../common/types/index.js';

type Handler = (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>;

const id = (req: AuthenticatedRequest): string => req.params['id'] as string;

export const documentsController: Record<
  'initiateUpload' | 'confirmUpload' | 'getPresignedDownloadUrl' | 'list' | 'delete',
  Handler
> = {
  async initiateUpload(req, res, next) {
    try {
      const dto = InitiateUploadDto.parse(req.body);
      res.status(201).json(ok(await documentsService.initiateUpload(req.user.id, dto, req)));
    } catch (err) {
      next(err);
    }
  },

  async confirmUpload(req, res, next) {
    try {
      res.json(ok(await documentsService.confirmUpload(id(req), req.user.id, req)));
    } catch (err) {
      next(err);
    }
  },

  async getPresignedDownloadUrl(req, res, next) {
    try {
      res.json(ok(await documentsService.getPresignedDownloadUrl(id(req), req.user.id, req.user.roles, req)));
    } catch (err) {
      next(err);
    }
  },

  async list(req, res, next) {
    try {
      const query = ListDocumentsQueryDto.parse(req.query);
      const result = await documentsService.list(req.user.id, req.user.roles, query);
      res.json(okPage(result.items, result.total, result.page, result.limit));
    } catch (err) {
      next(err);
    }
  },

  async delete(req, res, next) {
    try {
      await documentsService.delete(id(req), req.user.id, req.user.roles, req);
      res.status(200).json(ok({ message: 'Documento eliminado' }));
    } catch (err) {
      next(err);
    }
  },
};

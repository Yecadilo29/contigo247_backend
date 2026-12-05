import type { Response, NextFunction } from 'express';
import { usersService } from './users.service.js';
import { UpdateProfileDto, UpdateUserStatusDto, AssignRoleDto, ListUsersQueryDto, RoleParam } from './users.dto.js';
import { ok, okPage } from '../../common/types/index.js';
import type { AuthenticatedRequest } from '../../common/types/index.js';

type Handler = (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>;
const id = (req: AuthenticatedRequest): string => req.params['id'] as string;

export const usersController: Record<
  'getMe' | 'updateMe' | 'listUsers' | 'getUserById' | 'updateStatus' | 'assignRole' | 'removeRole' | 'deleteUser',
  Handler
> = {
  async getMe(req, res, next) {
    try {
      res.json(ok(await usersService.getProfile(req.user.id)));
    } catch (err) {
      next(err);
    }
  },

  async updateMe(req, res, next) {
    try {
      const dto = UpdateProfileDto.parse(req.body);
      res.json(ok(await usersService.updateProfile(req.user.id, dto, req)));
    } catch (err) {
      next(err);
    }
  },

  async listUsers(req, res, next) {
    try {
      const query = ListUsersQueryDto.parse(req.query);
      const r = await usersService.listUsers(req.user.id, query, req);
      res.json(okPage(r.items, r.total, r.page, r.limit));
    } catch (err) {
      next(err);
    }
  },

  async getUserById(req, res, next) {
    try {
      res.json(ok(await usersService.getUserById(req.user.id, id(req), req)));
    } catch (err) {
      next(err);
    }
  },

  async updateStatus(req, res, next) {
    try {
      const dto = UpdateUserStatusDto.parse(req.body);
      res.json(ok(await usersService.updateUserStatus(id(req), dto, req.user.id, req.user.roles, req)));
    } catch (err) {
      next(err);
    }
  },

  async assignRole(req, res, next) {
    try {
      const dto = AssignRoleDto.parse(req.body);
      res.json(ok(await usersService.assignRole(id(req), dto, req.user.id, req.user.roles, req)));
    } catch (err) {
      next(err);
    }
  },

  async removeRole(req, res, next) {
    try {
      const role = RoleParam.parse(req.params['role']);
      res.json(ok(await usersService.removeRole(id(req), role, req.user.id, req.user.roles, req)));
    } catch (err) {
      next(err);
    }
  },

  async deleteUser(req, res, next) {
    try {
      await usersService.deleteUser(id(req), req.user.id, req.user.roles, req);
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  },
};

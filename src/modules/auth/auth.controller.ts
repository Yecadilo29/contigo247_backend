import type { Request, Response, NextFunction } from 'express';
import { authService } from './auth.service.js';
import {
  RegisterDto,
  LoginDto,
  ForgotPasswordDto,
  ResetPasswordDto,
  ChangePasswordDto,
  VerifyEmailDto,
  ResendVerificationDto,
} from './auth.dto.js';
import { ok } from '../../common/types/index.js';
import type { AuthenticatedRequest } from '../../common/types/index.js';
import { env, isProduction } from '../../config/env.js';
import { REFRESH_TTL_SECONDS } from '../../common/utils/tokens.js';
import { AuthenticationError } from '../../common/errors/AppError.js';

// ─── Refresh-token cookie ─────────────────────────────

const REFRESH_COOKIE = 'refreshToken';

/**
 * HttpOnly (not readable by scripts → XSS cannot steal it), SameSite=Strict (never sent on
 * cross-site requests → no CSRF), Secure in production, and scoped to the auth routes only.
 */
const cookieBase = {
  httpOnly: true,
  secure: isProduction,
  sameSite: 'strict' as const,
  path: `${env.API_PREFIX}/auth`,
};

function extractRefreshToken(req: Request): string | undefined {
  const value = (req.cookies as Record<string, unknown> | undefined)?.[REFRESH_COOKIE];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function setRefreshTokenCookie(res: Response, token: string): void {
  res.cookie(REFRESH_COOKIE, token, { ...cookieBase, maxAge: REFRESH_TTL_SECONDS * 1000 });
}

function clearRefreshTokenCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE, cookieBase);
}

// ─── Controller ───────────────────────────────────────

export const authController = {
  /** POST /auth/register */
  async register(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const dto = RegisterDto.parse(req.body);
      const result = await authService.register(dto, req);

      if (result.requiresVerification || !result.tokens || !result.user) {
        res.status(201).json(
          ok({
            requiresVerification: true,
            message:
              'Si el correo es válido, enviamos un enlace de confirmación. Revisa tu bandeja de entrada.',
          }),
        );
        return;
      }

      setRefreshTokenCookie(res, result.tokens.refreshToken);
      res.status(201).json(
        ok({
          requiresVerification: false,
          user: result.user,
          accessToken: result.tokens.accessToken,
          expiresIn: result.tokens.expiresIn,
        }),
      );
    } catch (err) {
      next(err);
    }
  },

  /** POST /auth/login */
  async login(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const dto = LoginDto.parse(req.body);
      const result = await authService.login(dto, req);
      setRefreshTokenCookie(res, result.tokens.refreshToken);
      res.status(200).json(
        ok({
          user: result.user,
          accessToken: result.tokens.accessToken,
          expiresIn: result.tokens.expiresIn,
        }),
      );
    } catch (err) {
      next(err);
    }
  },

  /** POST /auth/refresh — the refresh token only ever travels in the HttpOnly cookie. */
  async refresh(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const rawToken = extractRefreshToken(req);
      if (!rawToken) {
        throw new AuthenticationError('No hay una sesión activa');
      }

      const tokens = await authService.refreshTokens(rawToken, req);
      setRefreshTokenCookie(res, tokens.refreshToken);
      res.status(200).json(ok({ accessToken: tokens.accessToken, expiresIn: tokens.expiresIn }));
    } catch (err) {
      next(err);
    }
  },

  /** POST /auth/logout — ends the session of the cookie; does not need a valid access token. */
  async logout(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      await authService.logout(extractRefreshToken(req), req);
      clearRefreshTokenCookie(res);
      res.status(200).json(ok({ message: 'Sesión cerrada' }));
    } catch (err) {
      next(err);
    }
  },

  /** POST /auth/logout-all */
  async logoutAll(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      await authService.logoutAll((req as AuthenticatedRequest).user.id, req);
      clearRefreshTokenCookie(res);
      res.status(200).json(ok({ message: 'Sesión cerrada en todos los dispositivos' }));
    } catch (err) {
      next(err);
    }
  },

  /** POST /auth/forgot-password — always 200 (no e-mail enumeration). */
  async forgotPassword(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const dto = ForgotPasswordDto.parse(req.body);
      await authService.forgotPassword(dto.email, req);
      res.status(200).json(
        ok({ message: 'Si existe una cuenta con ese correo, enviamos un enlace para restablecer la contraseña.' }),
      );
    } catch (err) {
      next(err);
    }
  },

  /** POST /auth/reset-password */
  async resetPassword(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const dto = ResetPasswordDto.parse(req.body);
      await authService.resetPassword(dto.token, dto.password, req);
      clearRefreshTokenCookie(res);
      res.status(200).json(ok({ message: 'Contraseña actualizada. Inicia sesión con tu nueva contraseña.' }));
    } catch (err) {
      next(err);
    }
  },

  /** POST /auth/change-password */
  async changePassword(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const dto = ChangePasswordDto.parse(req.body);
      await authService.changePassword(
        (req as AuthenticatedRequest).user.id,
        dto.currentPassword,
        dto.newPassword,
        req,
      );
      clearRefreshTokenCookie(res);
      res.status(200).json(ok({ message: 'Contraseña cambiada. Inicia sesión de nuevo.' }));
    } catch (err) {
      next(err);
    }
  },

  /** POST /auth/verify-email */
  async verifyEmail(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const dto = VerifyEmailDto.parse(req.body);
      await authService.verifyEmail(dto.token, req);
      res.status(200).json(ok({ message: 'Correo verificado. Ya puedes iniciar sesión.' }));
    } catch (err) {
      next(err);
    }
  },

  /** POST /auth/resend-verification — public, always 200. */
  async resendVerification(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const dto = ResendVerificationDto.parse(req.body);
      await authService.resendVerification(dto.email);
      res.status(200).json(
        ok({ message: 'Si la cuenta está pendiente de verificación, enviamos un nuevo enlace.' }),
      );
    } catch (err) {
      next(err);
    }
  },

  /** GET /auth/me — full profile of the signed-in user. */
  async me(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const profile = await authService.getProfile((req as AuthenticatedRequest).user.id);
      res.status(200).json(ok(profile));
    } catch (err) {
      next(err);
    }
  },
};

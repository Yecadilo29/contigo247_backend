import { Router } from 'express';
import { authController } from './auth.controller.js';
import { authenticate } from '../../middlewares/authenticate.js';
import {
  changePasswordLimiter,
  forgotPasswordLimiter,
  loginAccountLimiter,
  loginIpLimiter,
  refreshLimiter,
  registerLimiter,
  resendVerificationLimiter,
  tokenLinkLimiter,
} from '../../middlewares/rateLimiter.js';

const router: Router = Router();

// The global API limiter already covers every route; the limiters below are the stricter ones for
// credential-related actions. Each endpoint family has its OWN limiter (= its own counter), and only the
// attempts that matter are counted (failed logins, created accounts…). See middlewares/rateLimiter.ts.

// ─── Public routes ────────────────────────────────────

/** POST /auth/register — create an account (only created accounts count towards the limit) */
router.post('/register', registerLimiter, authController.register);

/** POST /auth/login — only failed attempts count, per IP and per account */
router.post('/login', loginIpLimiter, loginAccountLimiter, authController.login);

/** POST /auth/refresh — new access token from the HttpOnly refresh cookie */
router.post('/refresh', refreshLimiter, authController.refresh);

/** POST /auth/logout — revokes the session of the refresh cookie */
router.post('/logout', refreshLimiter, authController.logout);

/** POST /auth/forgot-password — always answers 200 */
router.post('/forgot-password', forgotPasswordLimiter, authController.forgotPassword);

/** POST /auth/reset-password — token from the e-mail */
router.post('/reset-password', tokenLinkLimiter, authController.resetPassword);

/** POST /auth/verify-email — token from the e-mail */
router.post('/verify-email', tokenLinkLimiter, authController.verifyEmail);

/** POST /auth/resend-verification — pending accounts cannot sign in, so this is public */
router.post('/resend-verification', resendVerificationLimiter, authController.resendVerification);

// ─── Authenticated routes ─────────────────────────────

router.get('/me', authenticate, authController.me);
router.post('/logout-all', authenticate, authController.logoutAll);
router.post('/change-password', authenticate, changePasswordLimiter, authController.changePassword);

export default router;

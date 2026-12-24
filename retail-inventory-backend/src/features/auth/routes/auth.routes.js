import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { register, signIn, signOut, me, forgotPassword, completePasswordReset } from '../controllers/auth.controller.js';
import { registerSchema, loginSchema, forgotPasswordSchema, resetPasswordSchema } from '../validation/auth.schemas.js';
import { validate } from '../../../shared/middleware/validate.js';
import { authenticate } from '../../../shared/middleware/authenticate.js';
import { asyncHandler } from '../../../shared/utils/async-handler.js';
import { idempotency } from '../../../shared/middleware/idempotency.js';

const router = Router();
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false, message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many authentication attempts. Try again later.' } } });
router.post('/register', authLimiter, validate(registerSchema), register);
router.post('/login', authLimiter, validate(loginSchema), signIn);
const passwordResetLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: 'draft-8', legacyHeaders: false, message: { success: true, message: 'If an account exists with this email, you will receive password reset instructions.' } });
router.post('/forgot-password', passwordResetLimiter, validate(forgotPasswordSchema), forgotPassword);
router.post('/reset-password', passwordResetLimiter, validate(resetPasswordSchema), completePasswordReset);
router.post('/logout', authenticate, idempotency, signOut);
router.get('/me', authenticate, asyncHandler(async (req, res) => me(req, res)));
export default router;

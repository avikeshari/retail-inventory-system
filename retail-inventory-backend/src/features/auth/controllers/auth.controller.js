import { env } from '../../../config/env.js';
import { asyncHandler } from '../../../shared/utils/async-handler.js';
import { login, registerShop } from '../services/auth.service.js';
import { requestPasswordReset, resetPassword } from '../services/password-recovery.service.js';

function setSessionCookie(res, token) {
  res.cookie(env.COOKIE_NAME, token, { httpOnly: true, secure: env.COOKIE_SECURE, sameSite: 'lax', path: '/', maxAge: 12 * 60 * 60 * 1000 });
}
export const register = asyncHandler(async (req, res) => {
  const result = await registerShop(req.validated.body, req.id);
  setSessionCookie(res, result.token);
  res.status(201).json({ success: true, data: { user: result.user, shop: result.shop, accessToken: result.token } });
});
export const signIn = asyncHandler(async (req, res) => {
  const result = await login(req.validated.body, req.id);
  setSessionCookie(res, result.token);
  res.status(200).json({ success: true, data: { user: result.user, shop: result.shop, accessToken: result.token } });
});
export const signOut = (req, res) => {
  res.clearCookie(env.COOKIE_NAME, { httpOnly: true, secure: env.COOKIE_SECURE, sameSite: 'lax', path: '/' });
  res.status(204).end();
};
export const me = (req, res) => res.json({ success: true, data: { user: { id: req.auth.user._id, name: req.auth.user.name, email: req.auth.user.email, role: req.auth.role }, shop: req.auth.shop } });

export const forgotPassword = asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  await requestPasswordReset(req.validated.body.email, req.id);
  res.status(200).json({
    success: true,
    message: 'If an account exists with this email, you will receive password reset instructions.'
  });
});

export const completePasswordReset = asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  await resetPassword(req.validated.body, req.id);
  res.clearCookie(env.COOKIE_NAME, { httpOnly: true, secure: env.COOKIE_SECURE, sameSite: 'lax', path: '/' });
  res.status(200).json({ success: true, message: 'Password has been reset. Please sign in.' });
});

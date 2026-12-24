import { z } from 'zod';
const email = z.string().trim().email().max(254).transform(v => v.toLowerCase());
const password = z.string().min(12).max(128)
  .regex(/[a-z]/, 'Password must include a lowercase letter')
  .regex(/[A-Z]/, 'Password must include an uppercase letter')
  .regex(/[0-9]/, 'Password must include a number');
const empty = { params: z.object({}), query: z.object({}) };

export const registerSchema = z.object({ body: z.object({ shopName: z.string().trim().min(2).max(120), name: z.string().trim().min(2).max(100), email, password }), ...empty });
export const loginSchema = z.object({ body: z.object({ email, password: z.string().min(1).max(128) }), ...empty });
export const forgotPasswordSchema = z.object({ body: z.object({ email }), ...empty });
export const resetPasswordSchema = z.object({
  body: z.object({
    token: z.string().regex(/^[a-f0-9]{64}$/i, 'Invalid reset token.'),
    password,
    confirmPassword: password
  }).refine(data => data.password === data.confirmPassword, {
    path: ['confirmPassword'], message: 'Passwords do not match.'
  }),
  ...empty
});

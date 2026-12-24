import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  API_PREFIX: z.string().default('/api/v1'),
  MONGODB_URI: z.string().min(1),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must contain at least 32 characters'),
  EMAIL_OUTBOX_ENCRYPTION_KEY: z.string().regex(/^[a-fA-F0-9]{64}$/, 'EMAIL_OUTBOX_ENCRYPTION_KEY must be 64 hexadecimal characters'),
  FRONTEND_URL: z.string().url().default('http://localhost:5173'),
  EMAIL_DELIVERY_ENABLED: z.enum(['true', 'false']).default('false').transform(v => v === 'true'),
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().email().optional(),
  JWT_EXPIRES_IN: z.string().default('12h'),
  COOKIE_NAME: z.string().default('rii_session'),
  COOKIE_SECURE: z.enum(['true', 'false']).default('false').transform(v => v === 'true'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  LOG_LEVEL: z.string().default('info'),
  BCRYPT_ROUNDS: z.coerce.number().int().min(10).max(14).default(12),
  IDEMPOTENCY_TTL_SECONDS: z.coerce.number().int().positive().default(86400),
  MAX_JSON_BODY: z.string().default('1mb')
});

const parsed = schema.superRefine((value, ctx) => {
  if (value.EMAIL_DELIVERY_ENABLED && (!value.RESEND_API_KEY || !value.EMAIL_FROM)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['RESEND_API_KEY'], message: 'RESEND_API_KEY and EMAIL_FROM are required when email delivery is enabled.' });
  }
  if (value.NODE_ENV === 'production' && !value.COOKIE_SECURE) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['COOKIE_SECURE'], message: 'COOKIE_SECURE must be true in production.' });
  }
}).safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}
export const env = Object.freeze(parsed.data);

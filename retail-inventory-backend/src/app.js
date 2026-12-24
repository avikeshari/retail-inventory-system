import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import pinoHttp from 'pino-http';
import { randomUUID } from 'node:crypto';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import authRoutes from './features/auth/routes/auth.routes.js';
import catalogueRoutes from './features/catalogue/routes/catalogue.routes.js';
import operationsRoutes from './features/operations.routes.js';
import { errorHandler, notFoundHandler } from './shared/middleware/error-handler.js';

export const app = express();
app.disable('x-powered-by');
app.set('trust proxy', env.NODE_ENV === 'production' ? 1 : false);
app.use((req, res, next) => {
  req.id = req.get('x-request-id')?.slice(0, 100) || randomUUID();
  res.set('X-Request-Id', req.id);
  next();
});
app.use(pinoHttp({ logger, customProps: req => ({ requestId: req.id }) }));
app.use(helmet());
app.use(cors({ origin: env.CORS_ORIGIN.split(',').map(v => v.trim()), credentials: true, methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'], allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Request-Id'] }));
app.use(express.json({ limit: env.MAX_JSON_BODY, strict: true }));
app.use(cookieParser());

app.get('/health/live', (req, res) => res.json({ success: true, data: { status: 'alive' } }));
app.get('/health/ready', (req, res) => {
  const ready = app.locals.databaseReady === true;
  res.status(ready ? 200 : 503).json({ success: ready, data: { status: ready ? 'ready' : 'not_ready' } });
});
app.use(`${env.API_PREFIX}/auth`, authRoutes);
app.use(`${env.API_PREFIX}`, catalogueRoutes);
app.use(`${env.API_PREFIX}`, operationsRoutes);
app.use(notFoundHandler);
app.use(errorHandler);

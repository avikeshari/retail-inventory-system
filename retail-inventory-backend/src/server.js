import mongoose from 'mongoose';
import { app } from './app.js';
import { connectDatabase } from './config/database.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { startEmailOutboxWorker } from './features/auth/services/email-outbox.worker.js';
import { startAlertEvaluatorWorker } from './features/alerts/services/alert-evaluator.worker.js';

// Import all models before index creation so the declared tenant/uniqueness/TTL indexes are installed.
import './features/auth/models/shop.model.js';
import './features/auth/models/user.model.js';
import './features/auth/models/audit-log.model.js';
import './features/auth/models/idempotency-key.model.js';
import './features/auth/models/password-reset-token.model.js';
import './features/auth/models/email-outbox.model.js';
import './features/catalogue/models/category.model.js';
import './features/catalogue/models/vendor.model.js';
import './features/catalogue/models/vendor-product.model.js';
import './features/catalogue/models/product.model.js';
import './features/catalogue/models/price-history.model.js';
import './features/inventory/models/inventory.model.js';
import './features/inventory/models/oversell-reconciliation.model.js';
import './features/inventory/models/stock-count.model.js';
import './features/sales/models/sale.model.js';
import './features/returns/models/return.model.js';
import './features/losses/models/loss.model.js';
import './features/imports/models/import-job.model.js';
import './features/imports/models/mapping-profile.model.js';
import './features/alerts/models/alert.model.js';

let server;
let stopEmailWorker;
let stopAlertWorker;

async function start() {
  await connectDatabase();
  if (env.NODE_ENV === 'production') {
    for (const model of mongoose.models ? Object.values(mongoose.models) : []) await model.createIndexes();
  }
  app.locals.databaseReady = true;
  stopEmailWorker = startEmailOutboxWorker();
  stopAlertWorker = startAlertEvaluatorWorker();
  server = app.listen(env.PORT, () => logger.info({ port: env.PORT }, 'Retail Inventory API listening'));
}

async function shutdown(signal) {
  logger.info({ signal }, 'Graceful shutdown started');
  app.locals.databaseReady = false;
  stopEmailWorker?.();
  stopAlertWorker?.();
  if (server) await new Promise(resolve => server.close(resolve));
  await mongoose.disconnect();
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', error => { logger.fatal({ err: error }, 'Unhandled promise rejection'); process.exit(1); });
process.on('uncaughtException', error => { logger.fatal({ err: error }, 'Uncaught exception'); process.exit(1); });

start().catch(error => { logger.fatal({ err: error }, 'Server startup failed'); process.exit(1); });
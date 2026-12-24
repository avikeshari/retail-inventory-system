import mongoose from 'mongoose';
import { ZodError } from 'zod';
import { AppError } from '../utils/app-error.js';
import { logger } from '../../config/logger.js';

export function notFoundHandler(req, res) {
  res.status(404).json({ success: false, error: { code: 'ROUTE_NOT_FOUND', message: 'Route not found.' } });
}

export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  let status = err.statusCode || 500;
  let code = err.code || 'INTERNAL_SERVER_ERROR';
  let message = err.message || 'An unexpected error occurred.';
  let details = err.details;

  if (err instanceof ZodError) {
    status = 400; code = 'VALIDATION_ERROR'; message = 'Request validation failed.';
    details = err.issues.map(({ path, message: issue }) => ({ path: path.join('.'), message: issue }));
  } else if (err instanceof mongoose.Error.ValidationError) {
    status = 400; code = 'VALIDATION_ERROR'; message = 'Database validation failed.';
    details = Object.values(err.errors).map(e => ({ path: e.path, message: e.message }));
  } else if (err?.code === 11000) {
    status = 409; code = 'DUPLICATE_RESOURCE'; message = 'A record with these unique values already exists.';
    details = { fields: Object.keys(err.keyPattern || {}) };
  } else if (err instanceof mongoose.Error.CastError || err?.name === 'BSONError') {
    status = 400; code = 'INVALID_IDENTIFIER'; message = 'A supplied identifier is invalid.';
  }

  if (status >= 500) logger.error({ err, requestId: req.id, path: req.originalUrl }, 'Request failed');
  else logger.warn({ code, status, requestId: req.id, path: req.originalUrl }, 'Request rejected');

  res.status(status).json({ success: false, error: { code, message, ...(details ? { details } : {}) } });
}
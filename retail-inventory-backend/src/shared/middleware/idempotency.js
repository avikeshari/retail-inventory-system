import { createHash } from 'node:crypto';
import { IdempotencyKey } from '../../features/auth/models/idempotency-key.model.js';
import { AppError } from '../utils/app-error.js';
import { env } from '../../config/env.js';

// Reserves a tenant-scoped key before the handler. Concurrent replays are rejected;
// completed responses are replayed exactly. Failed handlers release the reservation.
export async function idempotency(req, res, next) {
  const key = req.get('Idempotency-Key');
  if (!key) return next(new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key header is required for write requests.'));
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key)) {
    return next(new AppError(400, 'INVALID_IDEMPOTENCY_KEY', 'Idempotency-Key must be a UUID.'));
  }
  const fileChecksum = req.file?.buffer ? createHash('sha256').update(req.file.buffer).digest('hex') : undefined;
  const requestHash = createHash('sha256').update(JSON.stringify({ method: req.method, path: req.originalUrl, body: req.body, fileChecksum })).digest('hex');
  const expiresAt = new Date(Date.now() + env.IDEMPOTENCY_TTL_SECONDS * 1000);
  let record;
  try {
    record = await IdempotencyKey.create({ shopId: req.auth.shopId, key, requestHash, state: 'PROCESSING', expiresAt });
  } catch (error) {
    if (error.code !== 11000) return next(error);
    const existing = await IdempotencyKey.findOne({ shopId: req.auth.shopId, key });
    if (!existing) return next(new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Request key is already in use.'));
    if (existing.requestHash !== requestHash) return next(new AppError(409, 'IDEMPOTENCY_PAYLOAD_MISMATCH', 'This key was already used with a different request.'));
    if (existing.state === 'COMPLETED') {
      res.set('Idempotency-Replayed', 'true');
      return res.status(existing.statusCode).json(existing.responseBody);
    }
    return next(new AppError(409, 'REQUEST_IN_PROGRESS', 'A request with this key is still processing. Retry shortly.'));
  }

  const originalJson = res.json.bind(res);
  const originalEnd = res.end.bind(res);
  let responseCaptured = false;

  res.json = body => {
    if (responseCaptured) return originalJson(body);
    responseCaptured = true;
    const successful = res.statusCode < 400;
    const persist = successful
      ? IdempotencyKey.updateOne({ _id: record._id }, { $set: { state: 'COMPLETED', statusCode: res.statusCode, responseBody: body ?? null } })
      : IdempotencyKey.deleteOne({ _id: record._id });
    // Do not send a successful mutation response until its replay record is durable.
    // If persistence fails, retain PROCESSING so a retry cannot repeat the mutation.
    persist.then(() => originalJson(body)).catch(() => {
      if (!res.headersSent) originalJson({ success: false, error: { code: 'IDEMPOTENCY_PERSISTENCE_FAILED', message: 'The operation may have completed; retry with the same key.' } });
    });
    return res;
  };

  res.end = (...args) => {
    if (responseCaptured) return originalEnd(...args);
    responseCaptured = true;
    const successful = res.statusCode < 400;
    const persist = successful
      ? IdempotencyKey.updateOne({ _id: record._id }, { $set: { state: 'COMPLETED', statusCode: res.statusCode, responseBody: null } })
      : IdempotencyKey.deleteOne({ _id: record._id });
    persist.then(() => originalEnd(...args)).catch(() => {
      if (!res.headersSent) originalEnd(...args);
    });
    return res;
  };

  res.on('close', () => {
    if (!res.writableEnded) IdempotencyKey.deleteOne({ _id: record._id }).catch(() => { });
  });
  next();
}
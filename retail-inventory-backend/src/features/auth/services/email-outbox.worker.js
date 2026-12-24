import { EmailOutbox } from '../models/email-outbox.model.js';
import { PasswordResetToken } from '../models/password-reset-token.model.js';
import { decryptPayload } from '../../../shared/security/encrypted-payload.js';
import { sendPasswordResetEmail } from './email.service.js';
import { env } from '../../../config/env.js';
import { logger } from '../../../config/logger.js';

let running = false;

export async function processEmailOutboxBatch({ limit = 10 } = {}) {
  if (!env.EMAIL_DELIVERY_ENABLED || running) return;
  running = true;
  try {
    // Recover jobs abandoned by a process crash after their processing lease expired.
    await EmailOutbox.updateMany(
      { status: 'PROCESSING', updatedAt: { $lt: new Date(Date.now() - 2 * 60 * 1000) } },
      { $set: { status: 'RETRY', nextAttemptAt: new Date() } }
    );
    for (let i = 0; i < limit; i += 1) {
      const now = new Date();
      const job = await EmailOutbox.findOneAndUpdate(
        { status: { $in: ['PENDING', 'RETRY'] }, nextAttemptAt: { $lte: now } },
        { $set: { status: 'PROCESSING' }, $inc: { attempts: 1 } },
        { new: true, sort: { createdAt: 1 } }
      ).select('+encryptedPayload');
      if (!job) break;

      try {
        const tokenStillValid = await PasswordResetToken.exists({
          _id: job.passwordResetTokenId,
          userId: job.userId,
          usedAt: null,
          expiresAt: { $gt: now }
        });
        if (!tokenStillValid) {
          await EmailOutbox.updateOne({ _id: job._id, status: 'PROCESSING' }, { $set: { status: 'CANCELLED' }, $unset: { encryptedPayload: 1 } });
          continue;
        }

        const payload = decryptPayload(job.encryptedPayload);
        await sendPasswordResetEmail(payload);
        await EmailOutbox.updateOne(
          { _id: job._id, status: 'PROCESSING' },
          { $set: { status: 'SENT', sentAt: new Date() }, $unset: { encryptedPayload: 1, lastErrorCode: 1 } }
        );
      } catch (error) {
        const terminal = job.attempts >= 6;
        const delayMs = Math.min(60 * 60 * 1000, 30_000 * (2 ** Math.max(0, job.attempts - 1)));
        await EmailOutbox.updateOne(
          { _id: job._id, status: 'PROCESSING' },
          { $set: {
            status: terminal ? 'FAILED' : 'RETRY',
            nextAttemptAt: new Date(Date.now() + delayMs),
            lastErrorCode: String(error.code || 'EMAIL_DELIVERY_FAILED').slice(0, 80)
          }, ...(terminal ? { $unset: { encryptedPayload: 1 } } : {}) }
        );
        logger.warn({ outboxId: job._id, attempts: job.attempts, errorCode: error.code || 'EMAIL_DELIVERY_FAILED' }, 'Password reset email delivery failed');
      }
    }
  } finally {
    running = false;
  }
}

export function startEmailOutboxWorker() {
  if (!env.EMAIL_DELIVERY_ENABLED) {
    logger.info('Email delivery is disabled; password reset emails will remain queued.');
    return () => {};
  }
  const timer = setInterval(() => {
    processEmailOutboxBatch().catch(error => logger.error({ err: error }, 'Email outbox worker failed'));
  }, 5000);
  timer.unref?.();
  return () => clearInterval(timer);
}

import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { env } from '../../../config/env.js';
import { User } from '../models/user.model.js';
import { Shop } from '../models/shop.model.js';
import { PasswordResetToken } from '../models/password-reset-token.model.js';
import { EmailOutbox } from '../models/email-outbox.model.js';
import { AuditLog } from '../models/audit-log.model.js';
import { encryptPayload } from '../../../shared/security/encrypted-payload.js';
import { AppError } from '../../../shared/utils/app-error.js';

const TOKEN_TTL_MS = 15 * 60 * 1000;

export async function requestPasswordReset(email, requestId) {
  const user = await User.findOne({ email, status: 'ACTIVE' }).select('_id shopId email status');
  if (!user) return;
  const shop = await Shop.findOne({ _id: user.shopId, status: 'ACTIVE' }).select('_id');
  if (!shop) return;

  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MS);
  const resetUrl = new URL('/reset-password', env.FRONTEND_URL);
  resetUrl.hash = new URLSearchParams({ token: rawToken }).toString();

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await PasswordResetToken.deleteMany({ userId: user._id, usedAt: null }).session(session);
      await EmailOutbox.updateMany(
        { userId: user._id, status: { $in: ['PENDING', 'RETRY'] } },
        { $set: { status: 'CANCELLED' }, $unset: { encryptedPayload: 1 } },
        { session }
      );
      const [resetRecord] = await PasswordResetToken.create([{
        userId: user._id,
        tokenHash,
        expiresAt
      }], { session });
      await EmailOutbox.create([{
        type: 'PASSWORD_RESET',
        userId: user._id,
        passwordResetTokenId: resetRecord._id,
        encryptedPayload: encryptPayload({ to: user.email, resetUrl: resetUrl.toString() }),
        status: 'PENDING',
        nextAttemptAt: new Date()
      }], { session });
    });
  } finally {
    await session.endSession();
  }
}

export async function resetPassword({ token, password }, requestId) {
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const passwordHash = await bcrypt.hash(password, env.BCRYPT_ROUNDS);
  const session = await mongoose.startSession();
  let completed = false;

  try {
    await session.withTransaction(async () => {
      const resetRecord = await PasswordResetToken.findOne({
        tokenHash,
        usedAt: null,
        expiresAt: { $gt: new Date() }
      }).session(session);
      if (!resetRecord) throw new AppError(400, 'INVALID_OR_EXPIRED_RESET_TOKEN', 'The password reset link is invalid or has expired.');

      const user = await User.findOne({ _id: resetRecord.userId, status: 'ACTIVE' }).session(session);
      if (!user) throw new AppError(400, 'INVALID_OR_EXPIRED_RESET_TOKEN', 'The password reset link is invalid or has expired.');
      const shop = await Shop.findOne({ _id: user.shopId, status: 'ACTIVE' }).session(session);
      if (!shop) throw new AppError(400, 'INVALID_OR_EXPIRED_RESET_TOKEN', 'The password reset link is invalid or has expired.');

      user.passwordHash = passwordHash;
      user.tokenVersion = (user.tokenVersion || 0) + 1;
      await user.save({ session });

      resetRecord.usedAt = new Date();
      await resetRecord.save({ session });
      await PasswordResetToken.deleteMany({ userId: user._id, _id: { $ne: resetRecord._id } }).session(session);
      await EmailOutbox.updateMany(
        { userId: user._id, status: { $in: ['PENDING', 'RETRY'] } },
        { $set: { status: 'CANCELLED' }, $unset: { encryptedPayload: 1 } },
        { session }
      );
      await AuditLog.create([{
        shopId: user.shopId,
        operatorId: user._id,
        action: 'PASSWORD_RESET_COMPLETED',
        resourceType: 'User',
        resourceId: user._id,
        requestId
      }], { session });
      completed = true;
    });
  } finally {
    await session.endSession();
  }
  return { completed };
}

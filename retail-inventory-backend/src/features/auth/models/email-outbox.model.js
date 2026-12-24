import mongoose from 'mongoose';
const { Schema } = mongoose;

const emailOutboxSchema = new Schema({
  type: { type: String, enum: ['PASSWORD_RESET'], required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  passwordResetTokenId: { type: Schema.Types.ObjectId, ref: 'PasswordResetToken', required: true },
  encryptedPayload: { type: String, required: true, select: false },
  status: { type: String, enum: ['PENDING', 'PROCESSING', 'RETRY', 'SENT', 'CANCELLED', 'FAILED'], default: 'PENDING', index: true },
  attempts: { type: Number, default: 0 },
  nextAttemptAt: { type: Date, default: Date.now, index: true },
  lastErrorCode: { type: String, maxlength: 80 },
  sentAt: { type: Date, default: null }
}, { timestamps: true, versionKey: false });

emailOutboxSchema.index({ status:  1, nextAttemptAt: 1, createdAt: 1 });
emailOutboxSchema.index({ passwordResetTokenId: 1, status: 1 });

export const EmailOutbox = mongoose.model('EmailOutbox', emailOutboxSchema);

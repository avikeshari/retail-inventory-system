import mongoose from 'mongoose';
const { Schema } = mongoose;
const schema = new Schema({
  shopId: { type: Schema.Types.ObjectId, required: true },
  key: { type: String, required: true },
  requestHash: { type: String, required: true },
  state: { type: String, enum: ['PROCESSING', 'COMPLETED'], required: true },
  statusCode: Number,
  responseBody: Schema.Types.Mixed,
  expiresAt: { type: Date, required: true }
}, { timestamps: true, versionKey: false });
schema.index({ shopId: 1, key: 1 }, { unique: true });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const IdempotencyKey = mongoose.model('IdempotencyKey', schema);

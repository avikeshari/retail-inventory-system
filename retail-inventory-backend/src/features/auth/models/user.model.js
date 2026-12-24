import mongoose from 'mongoose';
const { Schema } = mongoose;
const userSchema = new Schema({
  shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ['OWNER'], default: 'OWNER', required: true },
  status: { type: String, enum: ['ACTIVE', 'DISABLED'], default: 'ACTIVE', required: true },
  tokenVersion: { type: Number, default: 0, min: 0 }
}, { timestamps: true, versionKey: false });
userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ shopId: 1, _id: 1 });
export const User = mongoose.model('User', userSchema);

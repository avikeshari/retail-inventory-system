import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  shopId: { type: mongoose.Schema.Types.ObjectId, required: true },
  name: { type: String, required: true, trim: true, maxlength: 80 },
  requiresExpiry: { type: Boolean, default: false },
  status: { type: String, enum: ['ACTIVE', 'INACTIVE'], default: 'ACTIVE' }
}, { timestamps: true, versionKey: false });
schema.index({ shopId: 1, name: 1 }, { unique: true });
export const Category = mongoose.model('Category', schema);

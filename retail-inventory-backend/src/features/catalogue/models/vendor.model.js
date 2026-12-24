import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  shopId: { type: mongoose.Schema.Types.ObjectId, required: true },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  gstin: { type: String, trim: true, uppercase: true, maxlength: 15 },
  contactName: { type: String, trim: true, maxlength: 100 },
  phone: { type: String, trim: true, maxlength: 20 },
  email: { type: String, trim: true, lowercase: true, maxlength: 254 },
  address: { type: String, trim: true, maxlength: 500 },
  status: { type: String, enum: ['ACTIVE', 'INACTIVE'], default: 'ACTIVE' }
}, { timestamps: true, versionKey: false });
schema.index({ shopId: 1, name: 1 });
schema.index({ shopId: 1, gstin: 1 }, { unique: true, partialFilterExpression: { gstin: { $type: 'string' } } });
export const Vendor = mongoose.model('Vendor', schema);

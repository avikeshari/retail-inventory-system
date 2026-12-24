import mongoose from 'mongoose';
const { Schema } = mongoose;
const shopSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  timezone: { type: String, default: 'Asia/Kolkata', required: true },
  currency: { type: String, enum: ['INR'], default: 'INR', required: true },
  status: { type: String, enum: ['ACTIVE', 'SUSPENDED'], default: 'ACTIVE', index: true }
}, { timestamps: true, versionKey: false });
export const Shop = mongoose.model('Shop', shopSchema);

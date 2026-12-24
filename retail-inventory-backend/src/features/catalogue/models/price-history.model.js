import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  shopId: { type: mongoose.Schema.Types.ObjectId, required: true },
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  vendorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Vendor' },
  priceType: { type: String, enum: ['PURCHASE', 'SELLING', 'MRP'], required: true },
  unitPrice: { type: mongoose.Schema.Types.Decimal128, required: true, min: 0 },
  taxInclusive: { type: Boolean, default: true },
  effectiveFrom: { type: Date, required: true },
  effectiveTo: { type: Date, default: null }
}, { timestamps: true, versionKey: false });
schema.index({ shopId: 1, productId: 1, priceType: 1, effectiveFrom: -1 });
export const PriceHistory = mongoose.model('PriceHistory', schema);

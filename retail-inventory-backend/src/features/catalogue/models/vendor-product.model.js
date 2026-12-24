import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  shopId: { type: mongoose.Schema.Types.ObjectId, required: true },
  vendorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Vendor', required: true },
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  packUom: { type: String, enum: ['PCS', 'G', 'ML', 'KG', 'L', 'PACK', 'BOX', 'CARTON'], required: true },
  packToBaseFactor: { type: mongoose.Schema.Types.Decimal128, required: true },
  vendorItemCode: { type: String, trim: true, maxlength: 80 },
  status: { type: String, enum: ['ACTIVE', 'INACTIVE'], default: 'ACTIVE' }
}, { timestamps: true, versionKey: false });
schema.index({ shopId: 1, vendorId: 1, productId: 1 }, { unique: true });
export const VendorProduct = mongoose.model('VendorProduct', schema);

import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  shopId: { type: mongoose.Schema.Types.ObjectId, required: true },
  categoryId: { type: mongoose.Schema.Types.ObjectId, ref: 'Category' },
  name: { type: String, required: true, trim: true, maxlength: 160 },
  brand: { type: String, trim: true, maxlength: 100 },
  variant: { type: String, trim: true, maxlength: 120 },
  baseUom: { type: String, enum: ['PCS', 'G', 'ML'], required: true },
  manufacturerBarcode: { type: String, trim: true, maxlength: 80 },
  internalCode: { type: String, required: true, trim: true, uppercase: true, immutable: true },
  parLevelQty: { type: mongoose.Schema.Types.Decimal128, min: 0 },
  status: { type: String, enum: ['ACTIVE', 'INACTIVE'], default: 'ACTIVE' }
}, { timestamps: true, versionKey: false });
schema.index({ shopId: 1, internalCode: 1 }, { unique: true });
schema.index({ shopId: 1, manufacturerBarcode: 1 }, { unique: true, partialFilterExpression: { manufacturerBarcode: { $type: 'string' } } });
schema.index({ shopId: 1, categoryId: 1, status: 1 });
schema.index({ shopId: 1, name: 'text', brand: 'text', variant: 'text' });
export const Product = mongoose.model('Product', schema);

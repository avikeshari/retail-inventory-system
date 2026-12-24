import mongoose from 'mongoose';
const { Schema } = mongoose;
const schema = new Schema({ shopId: { type: Schema.Types.ObjectId, required: true, index: true }, scope: { type: String, enum: ['PRODUCT','VENDOR','SECTION'], required: true }, scopeId: Schema.Types.ObjectId, productId: { type: Schema.Types.ObjectId, ref: 'Product' }, vendorId: { type: Schema.Types.ObjectId, ref: 'Vendor' }, categoryId: { type: Schema.Types.ObjectId, ref: 'Category' }, title: String, baseline: Schema.Types.Decimal128, threshold: Schema.Types.Decimal128, currentQty: Schema.Types.Decimal128, status: { type: String, enum: ['OPEN','ACKNOWLEDGED','RESOLVED'], default: 'OPEN' }, acknowledgedAt: Date, resolvedAt: Date, lastEvaluatedAt: Date }, { timestamps: true, versionKey: false });
schema.index({ shopId: 1, status: 1, scope: 1 }); schema.index({ shopId: 1, scope: 1, scopeId: 1, status: 1 });
export const Alert = mongoose.model('Alert', schema);

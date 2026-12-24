import mongoose from 'mongoose';
const { Schema } = mongoose;
const schema = new Schema({ shopId: { type: Schema.Types.ObjectId, required: true, index: true }, originalMovementId: { type: Schema.Types.ObjectId, ref: 'StockMovement', required: true }, saleId: { type: Schema.Types.ObjectId, ref: 'Sale', required: true }, productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true }, batchId: { type: Schema.Types.ObjectId, ref: 'InventoryBatch', required: true }, qty: { type: Schema.Types.Decimal128, required: true }, unitCost: { type: Schema.Types.Decimal128, required: true }, operatorId: { type: Schema.Types.ObjectId, required: true }, createdAt: { type: Date, default: Date.now, immutable: true } }, { versionKey: false });
schema.index({ shopId: 1, originalMovementId: 1 });
export const OversellReconciliation = mongoose.model('OversellReconciliation', schema);

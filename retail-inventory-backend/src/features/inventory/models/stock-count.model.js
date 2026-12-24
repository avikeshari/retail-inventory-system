import mongoose from 'mongoose';
const { Schema } = mongoose;
const schema = new Schema({
  shopId: { type: Schema.Types.ObjectId, required: true, index: true },
  status: { type: String, enum: ['DRAFT', 'COMMITTED'], default: 'DRAFT' },
  countedAt: { type: Date, default: Date.now },
  notes: { type: String, maxlength: 1000 },
  operatorId: { type: Schema.Types.ObjectId, required: true },
  committedAt: Date,
  lines: [{
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    batchId: { type: Schema.Types.ObjectId, ref: 'InventoryBatch', required: true },
    systemQty: { type: Schema.Types.Decimal128, required: true },
    countedQty: { type: Schema.Types.Decimal128, required: true },
    delta: Schema.Types.Decimal128,
    movementId: { type: Schema.Types.ObjectId, ref: 'StockMovement' }
  }]
}, { timestamps: true, versionKey: false });
schema.index({ shopId: 1, countedAt: -1 });
export const StockCount = mongoose.model('StockCount', schema);
